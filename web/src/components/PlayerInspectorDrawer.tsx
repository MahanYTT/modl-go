import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Check,
  Clock,
  Copy,
  FileText,
  Gavel,
  Globe,
  History,
  Inbox,
  Link2,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  StickyNote,
  Terminal,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation, type InspectorTab } from '../lib/context';
import {
  formatCountdown,
  formatDurationMs,
  formatPlaytime,
  formatRelativeTime,
  formatTerminalClock,
  formatTimestamp,
  isBedrockPlayer,
  toMs,
} from '../lib/format';
import type {
  DurationDetail,
  PlayerDetail,
  PlayerPunishment,
  PunishmentType,
  TerminalLogEntry,
} from '../lib/types';
import { PillButton } from './ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  Modal,
  RiskBadge,
  StatusPill,
} from './ui/Primitives';

function formatDurSpec(d?: DurationDetail): string {
  if (!d) return '—';
  const t = (d.type || '').toLowerCase();
  if (t.includes('permanent')) {
    return t.includes('mute') ? 'Perm Mute' : 'Perm Ban';
  }
  if (t === 'kick') return 'Kick';
  if (t === 'blacklist') return 'Blacklist';
  const action = t.includes('mute') ? 'Mute' : t.includes('ban') ? 'Ban' : d.type;
  const u = (d.unit || 'hours').slice(0, 1);
  return `${d.value}${u} ${action}`;
}

export function PlayerInspectorDrawer() {
  const {
    inspector,
    openInspector,
    closeInspector,
    user,
    punishmentTypes,
    realtimeTick,
    refreshLiveKpis,
    toast,
  } = useWorkstation();
  const navigate = useNavigate();

  const uuid = inspector.uuid;
  const [activeTab, setActiveTab] = useState<InspectorTab>(inspector.tab);
  const [player, setPlayer] = useState<PlayerDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [linkedAccounts, setLinkedAccounts] = useState<any[]>([]);
  const [scanningLinked, setScanningLinked] = useState(false);

  // Scoped logs
  const [logs, setLogs] = useState<any[]>([]);
  const [logKind, setLogKind] = useState<'all' | 'chat' | 'command'>('all');
  const [logSearch, setLogSearch] = useState('');
  const [logsLoading, setLogsLoading] = useState(false);
  const [contextEntries, setContextEntries] = useState<TerminalLogEntry[] | null>(null);
  const [contextPivotTs, setContextPivotTs] = useState<number>(0);

  // Scoped tickets & replays
  const [playerTickets, setPlayerTickets] = useState<any[]>([]);
  const [replays, setReplays] = useState<any[]>([]);

  // Punish tab state
  const [selectedOrdinal, setSelectedOrdinal] = useState<number>(6);
  const [severity, setSeverity] = useState<'low' | 'regular' | 'severe'>('regular');
  const [reason, setReason] = useState('');
  const [evidenceText, setEvidenceText] = useState('');
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [attachTicketId, setAttachTicketId] = useState('');
  const [customVal, setCustomVal] = useState<number>(24);
  const [customUnit, setCustomUnit] = useState<'minutes' | 'hours' | 'days' | 'permanent'>('hours');
  const [silent, setSilent] = useState(false);
  const [blockAlts, setBlockAlts] = useState(false);
  const [wipeStats, setWipeStats] = useState(false);
  const [preview, setPreview] = useState<any | null>(null);
  const [issuingPunishment, setIssuingPunishment] = useState(false);

  // Notes & Name history inputs
  const [newNote, setNewNote] = useState('');
  const [addingNote, setAddingNote] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [copiedUuid, setCopiedUuid] = useState(false);

  // History inline action modal (pardon / modify duration / add evidence)
  const [actionPunishment, setActionPunishment] = useState<{
    pun: PlayerPunishment;
    mode: 'pardon' | 'duration' | 'evidence';
  } | null>(null);
  const [modReason, setModReason] = useState('');
  const [modDurVal, setModDurVal] = useState(24);
  const [modDurUnit, setModDurUnit] = useState<'minutes' | 'hours' | 'days'>('hours');
  const [modEvUrl, setModEvUrl] = useState('');
  const [modBusy, setModBusy] = useState(false);

  useEffect(() => {
    setActiveTab(inspector.tab);
    if (inspector.attachTicketId !== undefined) {
      setAttachTicketId(inspector.attachTicketId || '');
    }
    if (inspector.preselectOrdinal !== undefined) {
      setSelectedOrdinal(inspector.preselectOrdinal);
    }
    if (inspector.prefillReason !== undefined) {
      setReason(inspector.prefillReason || '');
    }
  }, [
    inspector.uuid,
    inspector.tab,
    inspector.attachTicketId,
    inspector.preselectOrdinal,
    inspector.prefillReason,
  ]);

  const loadPlayer = useCallback(async () => {
    if (!uuid) return;
    setLoading(true);
    try {
      const rawDetail = await apiFetch<any>(`/v1/panel/players/${uuid}`);
      const unames = Array.isArray(rawDetail?.usernames) ? rawDetail.usernames : [];
      const latestName =
        rawDetail?.username ||
        rawDetail?.minecraftUsername ||
        (unames.length > 0 ? unames[unames.length - 1]?.username : '') ||
        uuid.slice(0, 8);
      const ips = Array.isArray(rawDetail?.ipAddresses) ? rawDetail.ipAddresses : [];
      const allLoginDates: string[] = [];
      for (const ip of ips) {
        if (Array.isArray(ip?.logins)) allLoginDates.push(...ip.logins);
      }
      allLoginDates.sort();
      const firstSeen =
        rawDetail?.firstSeen ||
        rawDetail?.firstJoined ||
        unames[0]?.date ||
        allLoginDates[0] ||
        rawDetail?.data?.firstLogin;
      const lastSeen =
        rawDetail?.lastSeen ||
        rawDetail?.lastLogin ||
        allLoginDates[allLoginDates.length - 1] ||
        unames[unames.length - 1]?.date ||
        rawDetail?.data?.lastLogin;
      const detail: PlayerDetail = {
        ...rawDetail,
        username: latestName,
        firstSeen,
        lastSeen,
        playtimeSeconds:
          rawDetail?.playtimeSeconds ??
          (typeof rawDetail?.playtimeHours === 'number'
            ? Math.round(rawDetail.playtimeHours * 3600)
            : 0),
      };
      setPlayer(detail);
      apiFetch<any>(`/v1/panel/players/${uuid}/linked`)
        .then((res) => {
          const list = Array.isArray(res?.linkedAccounts)
            ? res.linkedAccounts
            : Array.isArray(res?.players)
              ? res.players
              : [];
          setLinkedAccounts(list);
        })
        .catch(() => setLinkedAccounts([]));
    } catch (err: any) {
      toast({
        title: 'Could not load player profile',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [uuid, toast]);

  useEffect(() => {
    if (!uuid) {
      setPlayer(null);
      return;
    }
    loadPlayer();
  }, [uuid, realtimeTick, loadPlayer]);

  // Load preview whenever selectedOrdinal changes on Punish tab
  useEffect(() => {
    if (!uuid || activeTab !== 'punish') return;
    let cancelled = false;
    apiFetch<any>(
      `/v1/panel/players/${uuid}/punishments/preview?typeOrdinal=${selectedOrdinal}`,
    )
      .then((res) => {
        if (!cancelled) setPreview(res);
      })
      .catch(() => {
        if (!cancelled) setPreview(null);
      });
    return () => {
      cancelled = true;
    };
  }, [uuid, activeTab, selectedOrdinal, player?.punishments?.length]);

  // Load scoped logs when Logs tab opens
  const loadScopedLogs = useCallback(async () => {
    if (!uuid) return;
    setLogsLoading(true);
    try {
      const res = await apiFetch<{ items?: any[] }>(
        `/v1/panel/players/${uuid}/logs?kind=${logKind}&q=${encodeURIComponent(logSearch)}&limit=250`,
      );
      setLogs(Array.isArray(res?.items) ? res.items : []);
    } catch {
      setLogs([]);
    } finally {
      setLogsLoading(false);
    }
  }, [uuid, logKind, logSearch]);

  useEffect(() => {
    if (uuid && activeTab === 'logs') {
      loadScopedLogs();
    }
  }, [uuid, activeTab, loadScopedLogs]);

  // Load scoped tickets / replays when their tabs open
  useEffect(() => {
    if (!uuid) return;
    if (activeTab === 'tickets') {
      apiFetch<any>(`/v1/panel/tickets/player/${uuid}`)
        .then((res) => {
          const list = Array.isArray(res?.tickets)
            ? res.tickets
            : Array.isArray(res)
              ? res
              : [];
          setPlayerTickets(list);
        })
        .catch(() => setPlayerTickets([]));
    } else if (activeTab === 'names') {
      apiFetch<any>(`/v1/panel/players/${uuid}/replays`)
        .then((res) => setReplays(Array.isArray(res?.replays) ? res.replays : []))
        .catch(() => setReplays([]));
    }
  }, [uuid, activeTab]);

  useEffect(() => {
    if (!uuid) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !actionPunishment && !contextEntries) {
        closeInspector();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [uuid, actionPunishment, contextEntries, closeInspector]);

  const groupedTypes = useMemo(() => {
    const admin = punishmentTypes.filter((t) => t.category === 'Administrative' || t.ordinal <= 5);
    const social = punishmentTypes.filter((t) => t.category === 'Social' && t.ordinal > 5);
    const gameplay = punishmentTypes.filter((t) => t.category === 'Gameplay' && t.ordinal > 5);
    return { admin, social, gameplay };
  }, [punishmentTypes]);

  const selectedType: PunishmentType | undefined = useMemo(
    () => punishmentTypes.find((t) => t.ordinal === selectedOrdinal),
    [punishmentTypes, selectedOrdinal],
  );

  if (!uuid) return null;

  const isOnline = Boolean(player?.online ?? player?.isOnline ?? (player?.data as any)?.isOnline);
  const socialLevel = player?.status?.social || 'clean';
  const gameplayLevel = player?.status?.gameplay || 'clean';
  const socialPts = player?.status?.socialPoints ?? 0;
  const gameplayPts = player?.status?.gameplayPoints ?? 0;
  const bedrock = isBedrockPlayer(player?.username, player?.minecraftUuid || uuid);

  const currentOffenseTier: 'first' | 'medium' | 'habitual' = (() => {
    const pLevel = (preview?.offenseLevel || '').toLowerCase();
    if (pLevel === 'habitual') return 'habitual';
    if (pLevel === 'medium') return 'medium';
    if (pLevel === 'first') return 'first';
    const cat = selectedType?.category;
    const lv = (cat === 'Social' ? socialLevel : gameplayLevel).toLowerCase();
    if (lv === 'habitual') return 'habitual';
    if (lv === 'medium') return 'medium';
    return 'first';
  })();

  const handleCopyUuid = () => {
    navigator.clipboard.writeText(player?.minecraftUuid || uuid);
    setCopiedUuid(true);
    setTimeout(() => setCopiedUuid(false), 1800);
  };

  const handleScanAlts = async () => {
    setScanningLinked(true);
    try {
      const res = await apiFetch<any>(`/v1/panel/players/${uuid}/find-linked`, {
        method: 'POST',
      });
      await loadPlayer();
      const foundCount =
        typeof res?.linkedAccountsFound === 'number'
          ? res.linkedAccountsFound
          : Array.isArray(res?.linkedAccounts)
            ? res.linkedAccounts.length
            : linkedAccounts.length;
      toast({
        title: 'IP linkage scan complete',
        description: res?.message || `Found ${foundCount} linked account(s)`,
      });
    } catch (err: any) {
      toast({ title: 'Alt scan failed', description: err?.message, tone: 'error' });
    } finally {
      setScanningLinked(false);
    }
  };

  const handleIssuePunishment = async () => {
    if (!selectedType) return;
    setIssuingPunishment(true);
    try {
      const isManualCustom =
        selectedType.ordinal === 1 ||
        selectedType.ordinal === 2 ||
        selectedType.ordinal === 4;

      let durationMs: number | undefined;
      if (isManualCustom) {
        if (customUnit === 'permanent') {
          durationMs = -1;
        } else {
          const mult =
            customUnit === 'minutes'
              ? 60_000
              : customUnit === 'hours'
                ? 3_600_000
                : 86_400_000;
          durationMs = Math.max(1, Number(customVal || 1)) * mult;
        }
      }

      const evidenceList: any[] = [];
      if (evidenceText.trim() || evidenceUrl.trim()) {
        evidenceList.push({
          text: evidenceText.trim() || evidenceUrl.trim(),
          fileUrl: evidenceUrl.trim() || undefined,
          type: evidenceUrl.trim() ? 'LINK' : 'TEXT',
          issuerName: user?.minecraftUsername || user?.username || user?.email,
          issuerId: user?.id,
        });
      }

      const payload: Record<string, any> = {
        typeOrdinal: selectedType.ordinal,
        severity: selectedType.singleSeverityPunishment ? 'regular' : severity,
        reason: reason.trim() || selectedType.playerDescription || selectedType.name,
        issuerName: user?.minecraftUsername || user?.username || user?.email,
        issuerId: user?.id,
        evidence: evidenceList,
        attachedTicketIds: attachTicketId.trim() ? [attachTicketId.trim()] : [],
        data: {
          silent,
          altBlocking: blockAlts,
          wipeAfterExpiry: wipeStats,
        },
      };
      if (durationMs !== undefined && durationMs > 0) {
        payload.duration = String(durationMs);
      }

      await apiFetch(`/v1/panel/players/${uuid}/punishments`, {
        method: 'POST',
        body: payload,
      });

      toast({
        title: `${selectedType.name} issued to ${player?.username || uuid}`,
        description: attachTicketId
          ? `Linked to ticket #${attachTicketId}`
          : 'Synced to Minecraft servers over realtime WS',
        tone: 'success',
      });
      setReason('');
      setEvidenceText('');
      setEvidenceUrl('');
      await loadPlayer();
      await refreshLiveKpis();
      setActiveTab('history');
    } catch (err: any) {
      toast({
        title: 'Punishment failed',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setIssuingPunishment(false);
    }
  };

  const handlePunishmentModSubmit = async () => {
    if (!actionPunishment) return;
    setModBusy(true);
    try {
      const { pun, mode } = actionPunishment;
      if (mode === 'pardon') {
        await apiFetch(
          `/v1/panel/players/${uuid}/punishments/${pun.id}/modifications`,
          {
            method: 'POST',
            body: {
              type: 'MANUAL_PARDON',
              reason: modReason.trim() || 'Revoked via Modl Workstation',
              issuerName: user?.minecraftUsername || user?.username || user?.email,
              issuerId: user?.id,
            },
          },
        );
        toast({ title: 'Punishment revoked / pardoned' });
      } else if (mode === 'duration') {
        const mult =
          modDurUnit === 'minutes'
            ? 60_000
            : modDurUnit === 'hours'
              ? 3_600_000
              : 86_400_000;
        const effectiveMs = Math.max(1, Number(modDurVal || 1)) * mult;
        await apiFetch(
          `/v1/panel/players/${uuid}/punishments/${pun.id}/modifications`,
          {
            method: 'POST',
            body: {
              type: 'MANUAL_DURATION_CHANGE',
              effectiveDuration: String(effectiveMs),
              reason: modReason.trim() || 'Modified duration via Modl Workstation',
              issuerName: user?.minecraftUsername || user?.username || user?.email,
              issuerId: user?.id,
            },
          },
        );
        toast({ title: 'Punishment duration updated' });
      } else if (mode === 'evidence') {
        await apiFetch(`/v1/panel/players/${uuid}/punishments/${pun.id}/evidence`, {
          method: 'POST',
          body: {
            text: modReason.trim() || modEvUrl.trim(),
            fileUrl: modEvUrl.trim() || undefined,
            type: modEvUrl.trim() ? 'LINK' : 'TEXT',
            issuerName: user?.minecraftUsername || user?.username || user?.email,
            issuerId: user?.id,
          },
        });
        toast({ title: 'Proof attached to punishment' });
      }
      setActionPunishment(null);
      setModReason('');
      setModEvUrl('');
      await loadPlayer();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({ title: 'Update failed', description: err?.message, tone: 'error' });
    } finally {
      setModBusy(false);
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNote.trim()) return;
    setAddingNote(true);
    try {
      await apiFetch(`/v1/panel/players/${uuid}/notes`, {
        method: 'POST',
        body: {
          text: newNote.trim(),
          issuerName: user?.minecraftUsername || user?.username || user?.email,
          issuerId: user?.id,
        },
      });
      setNewNote('');
      toast({ title: 'Staff note added' });
      loadPlayer();
    } catch (err: any) {
      toast({ title: 'Failed to add note', description: err?.message, tone: 'error' });
    } finally {
      setAddingNote(false);
    }
  };

  const handleAddUsername = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUsername.trim()) return;
    try {
      await apiFetch(`/v1/panel/players/${uuid}/usernames`, {
        method: 'POST',
        body: { username: newUsername.trim() },
      });
      setNewUsername('');
      toast({ title: 'Username alias recorded' });
      loadPlayer();
    } catch (err: any) {
      toast({ title: 'Could not add username', description: err?.message, tone: 'error' });
    }
  };

  const openLogContext = async (entry: any) => {
    try {
      const res = await apiFetch<{ entries?: TerminalLogEntry[] }>(
        `/v1/panel/logs/context?kind=${entry.kind}&id=${encodeURIComponent(entry.id)}&timestamp=${entry.timestamp}&window=20`,
      );
      setContextPivotTs(Number(entry.timestamp || 0));
      setContextEntries(Array.isArray(res?.entries) ? res.entries : []);
    } catch (err: any) {
      toast({ title: 'Could not load context', description: err?.message, tone: 'error' });
    }
  };

  const tabs: Array<{ id: InspectorTab; label: string; icon: React.ReactNode; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: <Activity className="h-3.5 w-3.5" /> },
    { id: 'punish', label: 'Punish', icon: <Gavel className="h-3.5 w-3.5" /> },
    {
      id: 'history',
      label: 'History',
      icon: <History className="h-3.5 w-3.5" />,
      count: player?.punishments?.length || 0,
    },
    { id: 'logs', label: 'Chat & Cmds', icon: <Terminal className="h-3.5 w-3.5" /> },
    {
      id: 'notes',
      label: 'Notes',
      icon: <StickyNote className="h-3.5 w-3.5" />,
      count: player?.notes?.length || 0,
    },
    { id: 'tickets', label: 'Tickets', icon: <Inbox className="h-3.5 w-3.5" /> },
    { id: 'names', label: 'Names & Replays', icon: <FileText className="h-3.5 w-3.5" /> },
  ];

  const sortedPunishments = [...(player?.punishments || [])].sort(
    (a, b) => toMs(b.issued) - toMs(a.issued),
  );
  const latestIp =
    player?.ipAddresses && player.ipAddresses.length > 0
      ? player.ipAddresses[player.ipAddresses.length - 1]
      : undefined;

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[2px]"
        onClick={closeInspector}
      />

      <aside className="relative z-10 flex h-full w-full max-w-3xl flex-col glass-surface-elevated border-l border-white/[0.1] animate-slide-in-right">
        {/* Top Player Header */}
        <div className="border-b border-white/[0.08] px-6 pt-5 pb-4">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-4 min-w-0">
              <McAvatar
                uuid={player?.minecraftUuid || uuid}
                username={player?.username}
                size={52}
                online={isOnline}
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-lg font-bold tracking-tight text-white">
                    {player?.username || 'Loading player…'}
                  </h2>
                  <StatusPill
                    tone={isOnline ? 'emerald' : 'neutral'}
                    dot
                    pulse={isOnline}
                  >
                    {isOnline
                      ? `Online${player?.lastServer ? ` · ${player.lastServer}` : ''}`
                      : 'Offline'}
                  </StatusPill>
                  {bedrock && <StatusPill tone="indigo">Bedrock / Floodgate</StatusPill>}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyUuid}
                    className="inline-flex items-center gap-1.5 rounded-md bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-[#a1a8b8] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
                    title="Copy Minecraft UUID"
                  >
                    <span>{player?.minecraftUuid || uuid}</span>
                    {copiedUuid ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 opacity-70" />
                    )}
                  </button>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <RiskBadge category="Social" level={socialLevel} points={socialPts} />
                  <RiskBadge
                    category="Gameplay"
                    level={gameplayLevel}
                    points={gameplayPts}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {activeTab !== 'punish' && (
                <PillButton
                  variant="danger"
                  size="sm"
                  icon={<Gavel className="h-3.5 w-3.5" />}
                  onClick={() => setActiveTab('punish')}
                >
                  Punish
                </PillButton>
              )}
              <button
                type="button"
                onClick={closeInspector}
                className="rounded-full p-2 text-[#6c7486] hover:bg-white/[0.08] hover:text-white transition-colors cursor-pointer"
                aria-label="Close Inspector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Inspector Sub-Tabs */}
          <div className="mt-4 flex items-center gap-1 overflow-x-auto pb-0.5">
            {tabs.map((t) => {
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                    active
                      ? t.id === 'punish'
                        ? 'bg-red-500/20 text-red-300 border border-red-500/35'
                        : 'bg-white/[0.09] text-white border border-white/[0.14]'
                      : 'text-[#a1a8b8] border border-transparent hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                  {typeof t.count === 'number' && t.count > 0 && (
                    <span className="rounded-full bg-white/[0.08] px-1.5 font-mono text-[10px]">
                      {t.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-6">
          {loading && !player ? (
            <div className="py-16 text-center text-xs text-[#6c7486]">
              Loading player telemetry…
            </div>
          ) : activeTab === 'overview' ? (
            <div className="space-y-5">
              {/* Skin Render + Telemetry Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-[140px_1fr] gap-4">
                <GlassPanel className="flex flex-col items-center justify-center p-4">
                  <McAvatar
                    uuid={player?.minecraftUuid || uuid}
                    username={player?.username}
                    size={56}
                    body
                  />
                  <span className="mt-2 font-mono text-[10px] text-[#6c7486]">
                    SKIN RENDER
                  </span>
                </GlassPanel>

                <div className="grid grid-cols-2 gap-3">
                  <GlassPanel className="p-3.5">
                    <div className="text-[11px] text-[#6c7486]">Total Playtime</div>
                    <div className="mt-1 font-mono text-base font-semibold text-white tabular-nums">
                      {formatPlaytime(
                        player?.totalPlaytimeSeconds ??
                          (player?.data as any)?.totalPlaytimeSeconds,
                      )}
                    </div>
                    <div className="mt-1 text-[11px] text-[#6c7486]">
                      Server: {player?.lastServer || (player?.data as any)?.lastServer || 'lobby'}
                    </div>
                  </GlassPanel>

                  <GlassPanel className="p-3.5">
                    <div className="text-[11px] text-[#6c7486]">Last Seen</div>
                    <div className="mt-1 font-mono text-base font-semibold text-white">
                      {formatRelativeTime(player?.lastSeen || player?.lastLogin)}
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-[#6c7486]">
                      First: {formatTimestamp(player?.firstSeen)}
                    </div>
                  </GlassPanel>

                  <GlassPanel className="p-3.5">
                    <div className="text-[11px] text-[#6c7486]">Geo & Network</div>
                    <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-white">
                      <Globe className="h-3.5 w-3.5 text-indigo-400" />
                      <span>
                        {latestIp?.country ||
                          ((player?.data as any)?.country as string) ||
                          'Unknown'}
                      </span>
                      {latestIp?.region && (
                        <span className="text-xs font-normal text-[#a1a8b8]">
                          ({latestIp.region})
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate font-mono text-[10px] text-[#6c7486]">
                      {latestIp?.asn || ((player?.data as any)?.asn as string) || 'ASN N/A'}
                    </div>
                  </GlassPanel>

                  <GlassPanel className="p-3.5">
                    <div className="text-[11px] text-[#6c7486]">Connection Risk</div>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {latestIp?.proxy || (player?.data as any)?.proxy ? (
                        <StatusPill tone="crimson">VPN / Proxy</StatusPill>
                      ) : (
                        <StatusPill tone="emerald">Residential</StatusPill>
                      )}
                      {(latestIp?.hosting || (player?.data as any)?.hosting) && (
                        <StatusPill tone="amber">Hosting ASN</StatusPill>
                      )}
                    </div>
                    <div className="mt-1.5 font-mono text-[10px] text-[#6c7486]">
                      {player?.ipAddresses?.length || 0} recorded IP(s)
                    </div>
                  </GlassPanel>
                </div>
              </div>

              {/* Linked Alt Accounts Section */}
              <GlassPanel className="p-4">
                <div className="flex items-center justify-between gap-3 mb-3">
                  <div className="flex items-center gap-2">
                    <Link2 className="h-4 w-4 text-indigo-400" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                      Linked Alt Accounts ({linkedAccounts.length || player?.linkedAccounts?.length || 0})
                    </h3>
                  </div>
                  <PillButton
                    variant="ghost"
                    size="xs"
                    loading={scanningLinked}
                    icon={<RefreshCw className="h-3 w-3" />}
                    onClick={handleScanAlts}
                  >
                    Scan Shared IPs
                  </PillButton>
                </div>

                {linkedAccounts.length === 0 ? (
                  <p className="text-xs text-[#6c7486]">
                    No shared-IP alt accounts linked yet. Run &ldquo;Scan Shared IPs&rdquo; to cross-reference login IPs.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {linkedAccounts.map((alt: any) => {
                      const altUuid = alt.minecraftUuid || alt.uuid || alt;
                      const altName = alt.username || alt.currentUsername || altUuid;
                      return (
                        <button
                          key={altUuid}
                          type="button"
                          onClick={() => openInspector(altUuid, 'overview')}
                          className="flex items-center justify-between gap-2.5 rounded-xl border border-white/[0.08] bg-white/[0.025] p-2.5 text-left hover:bg-white/[0.06] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <McAvatar uuid={altUuid} username={altName} size={28} />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-semibold text-white">
                                {altName}
                              </div>
                              <div className="truncate font-mono text-[10px] text-[#6c7486]">
                                {altUuid}
                              </div>
                            </div>
                          </div>
                          {alt.activeBan && <StatusPill tone="crimson">Banned</StatusPill>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </GlassPanel>

              {/* IP Telemetry Table */}
              {Array.isArray(player?.ipAddresses) && player.ipAddresses.length > 0 && (
                <GlassPanel className="p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white mb-3">
                    IP Session Telemetry
                  </h3>
                  <div className="space-y-1.5">
                    {player.ipAddresses.slice(-6).reverse().map((ip, idx) => (
                      <div
                        key={`${ip.ipAddress}-${idx}`}
                        className="flex items-center justify-between gap-3 rounded-xl bg-white/[0.02] px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-mono text-[#f4f5f7]">{ip.ipAddress}</span>
                          {ip.country && (
                            <span className="text-[#a1a8b8]">{ip.country}</span>
                          )}
                          {ip.proxy && <StatusPill tone="crimson">Proxy</StatusPill>}
                        </div>
                        <span className="font-mono text-[11px] text-[#6c7486]">
                          {Array.isArray(ip.logins) ? `${ip.logins.length} logins` : '1 login'} ·{' '}
                          {formatRelativeTime(ip.firstLogin)}
                        </span>
                      </div>
                    ))}
                  </div>
                </GlassPanel>
              )}
            </div>
          ) : activeTab === 'punish' ? (
            /* 1-CLICK TRIAGE PUNISH WORKFLOW */
            <div className="space-y-5">
              {attachTicketId && (
                <div className="flex items-center justify-between rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs text-indigo-200">
                  <span>
                    Attaching punishment to report ticket{' '}
                    <strong className="font-mono">#{attachTicketId}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachTicketId('')}
                    className="text-indigo-300 hover:text-white cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

              {/* 18 Configured Punishment Types grouped into 3 canonical OrbitalSMP categories */}
              {[
                {
                  title: 'Chat & Social (Ordinals 6–11)',
                  items: groupedTypes.social,
                  accent: 'text-blue-400',
                },
                {
                  title: 'Game & Account (Ordinals 12–17)',
                  items: groupedTypes.gameplay,
                  accent: 'text-amber-400',
                },
                {
                  title: 'Administrative Actions (Ordinals 0–5)',
                  items: groupedTypes.admin,
                  accent: 'text-red-400',
                },
              ].map((section) => (
                <div key={section.title}>
                  <div
                    className={`mb-2 text-[11px] font-semibold uppercase tracking-wider ${section.accent}`}
                  >
                    {section.title}
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {section.items.map((pt) => {
                      const selected = pt.ordinal === selectedOrdinal;
                      return (
                        <button
                          key={pt.ordinal}
                          type="button"
                          onClick={() => setSelectedOrdinal(pt.ordinal)}
                          className={`rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                            selected
                              ? 'border-indigo-400/60 bg-indigo-500/15 shadow-[0_0_0_1px_rgba(99,102,241,0.3)]'
                              : 'border-white/[0.08] bg-white/[0.025] hover:bg-white/[0.05] hover:border-white/[0.15]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate text-xs font-semibold text-white">
                              {pt.name}
                            </span>
                            <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] text-[#a1a8b8]">
                              #{pt.ordinal}
                            </span>
                          </div>
                          {pt.staffDescription && (
                            <p className="mt-1 line-clamp-2 text-[10px] text-[#6c7486] leading-snug">
                              {pt.staffDescription}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}

              {/* Escalation Preview Matrix (1st -> Medium -> Habitual auto-highlighted) */}
              {selectedType && (
                <GlassPanel className="p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-white">
                        {selectedType.name} · Escalation Preview
                      </div>
                      <div className="text-[11px] text-[#6c7486]">
                        Current player tier:{' '}
                        <strong className="uppercase text-amber-300 font-mono">
                          {currentOffenseTier} offense
                        </strong>
                      </div>
                    </div>
                    {selectedType.points && (
                      <span className="font-mono text-[11px] text-[#a1a8b8]">
                        +{selectedType.points[severity] ?? 0} offender pts
                      </span>
                    )}
                  </div>

                  {selectedType.durations && !selectedType.singleSeverityPunishment ? (
                    <div className="space-y-2">
                      <div className="grid grid-cols-4 gap-2 text-[10px] font-mono uppercase text-[#6c7486] px-1">
                        <span>Severity</span>
                        <span
                          className={
                            currentOffenseTier === 'first' ? 'text-emerald-400 font-bold' : ''
                          }
                        >
                          1st Offense {currentOffenseTier === 'first' ? '★' : ''}
                        </span>
                        <span
                          className={
                            currentOffenseTier === 'medium' ? 'text-amber-300 font-bold' : ''
                          }
                        >
                          2nd / Medium {currentOffenseTier === 'medium' ? '★' : ''}
                        </span>
                        <span
                          className={
                            currentOffenseTier === 'habitual' ? 'text-red-400 font-bold' : ''
                          }
                        >
                          3rd+ / Habitual {currentOffenseTier === 'habitual' ? '★' : ''}
                        </span>
                      </div>
                      {(['low', 'regular', 'severe'] as const).map((sevKey) => {
                        const row = selectedType.durations?.[sevKey];
                        const activeSev = severity === sevKey;
                        return (
                          <button
                            key={sevKey}
                            type="button"
                            onClick={() => setSeverity(sevKey)}
                            className={`w-full grid grid-cols-4 items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-all cursor-pointer ${
                              activeSev
                                ? 'border-indigo-400/50 bg-indigo-500/14 text-white'
                                : 'border-white/[0.07] bg-white/[0.02] text-[#a1a8b8] hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="font-semibold capitalize">{sevKey}</span>
                            {(['first', 'medium', 'habitual'] as const).map((tier) => {
                              const highlight = activeSev && currentOffenseTier === tier;
                              return (
                                <span
                                  key={tier}
                                  className={`font-mono text-[11px] ${
                                    highlight
                                      ? 'rounded-md bg-amber-400/20 px-1.5 py-0.5 font-bold text-amber-200 border border-amber-400/40 w-fit'
                                      : ''
                                  }`}
                                >
                                  {formatDurSpec(row?.[tier])}
                                </span>
                              );
                            })}
                          </button>
                        );
                      })}
                    </div>
                  ) : (selectedType.ordinal === 1 ||
                      selectedType.ordinal === 2 ||
                      selectedType.ordinal === 4) ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#a1a8b8] mb-1">
                          Duration Value
                        </label>
                        <input
                          type="number"
                          min={1}
                          disabled={customUnit === 'permanent'}
                          value={customVal}
                          onChange={(e) => setCustomVal(Number(e.target.value))}
                          className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#a1a8b8] mb-1">
                          Duration Unit
                        </label>
                        <select
                          value={customUnit}
                          onChange={(e) => setCustomUnit(e.target.value as any)}
                          className="w-full rounded-xl glass-input px-3 py-2 text-xs bg-[#12161f]"
                        >
                          <option value="minutes">minutes</option>
                          <option value="hours">hours</option>
                          <option value="days">days</option>
                          <option value="permanent">permanent</option>
                        </select>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl bg-white/[0.03] px-3 py-2 text-xs text-[#a1a8b8]">
                      {selectedType.ordinal === 0
                        ? 'Instant Kick from active Minecraft server.'
                        : selectedType.ordinal === 5
                          ? 'Permanent Blacklist across player & linked accounts.'
                          : 'Single-severity permanent restriction until condition resolved / appealed.'}
                    </div>
                  )}

                  {/* Reason & Evidence Inputs */}
                  <div className="space-y-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-[#a1a8b8] mb-1">
                        Player-Facing Reason
                      </label>
                      <input
                        type="text"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder={
                          selectedType.playerDescription || `Reason for ${selectedType.name}…`
                        }
                        className="w-full rounded-xl glass-input px-3 py-2 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] font-medium text-[#a1a8b8] mb-1">
                          Proof / Evidence Note
                        </label>
                        <input
                          type="text"
                          value={evidenceText}
                          onChange={(e) => setEvidenceText(e.target.value)}
                          placeholder="Chat snippet, clip note, anticheat flag…"
                          className="w-full rounded-xl glass-input px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-[#a1a8b8] mb-1">
                          Evidence URL (optional)
                        </label>
                        <input
                          type="url"
                          value={evidenceUrl}
                          onChange={(e) => setEvidenceUrl(e.target.value)}
                          placeholder="https://..."
                          className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
                        />
                      </div>
                    </div>

                    {/* Enforcement Flags */}
                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#a1a8b8]">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={silent}
                          onChange={(e) => setSilent(e.target.checked)}
                          className="rounded accent-indigo-500"
                        />
                        <span>Silent broadcast</span>
                      </label>
                      {selectedType.canBeAltBlocking && (
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={blockAlts}
                            onChange={(e) => setBlockAlts(e.target.checked)}
                            className="rounded accent-indigo-500"
                          />
                          <span>Block alt IPs</span>
                        </label>
                      )}
                      {selectedType.canBeStatWiping && (
                        <label className="inline-flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={wipeStats}
                            onChange={(e) => setWipeStats(e.target.checked)}
                            className="rounded accent-red-500"
                          />
                          <span>Flag stat wipe</span>
                        </label>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-end pt-2">
                    <PillButton
                      variant="danger"
                      size="lg"
                      loading={issuingPunishment}
                      icon={<Gavel className="h-4 w-4" />}
                      onClick={handleIssuePunishment}
                    >
                      Issue {selectedType.name}
                    </PillButton>
                  </div>
                </GlassPanel>
              )}
            </div>
          ) : activeTab === 'history' ? (
            /* PUNISHMENT TIMELINE + INLINE REVOKE / MODIFY / PROOF */
            <div className="space-y-3">
              {sortedPunishments.length === 0 ? (
                <EmptyState
                  icon={<Shield className="h-5 w-5 text-emerald-400" />}
                  title="Clean Moderation Record"
                  description="This player has no punishments on OrbitalSMP."
                />
              ) : (
                sortedPunishments.map((p) => {
                  const typeMeta = punishmentTypes.find((t) => t.ordinal === p.typeOrdinal);
                  const isActive = Boolean(p.active && !p.pardoned);
                  const isPardoned = Boolean(p.pardoned);
                  const expMs = toMs(p.effectiveExpiry ?? p.expires);
                  return (
                    <GlassPanel key={p.id} className="p-4 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-sm text-white">
                            {p.typeName || typeMeta?.name || p.type || `Type #${p.typeOrdinal}`}
                          </span>
                          <span className="font-mono text-[11px] text-[#6c7486]">
                            #{p.id}
                          </span>
                          {isPardoned ? (
                            <StatusPill tone="neutral">Revoked / Pardoned</StatusPill>
                          ) : isActive ? (
                            <StatusPill tone="crimson" dot pulse>
                              Active · {expMs ? formatCountdown(expMs) : 'Permanent'}
                            </StatusPill>
                          ) : (
                            <StatusPill tone="emerald">Expired</StatusPill>
                          )}
                          {p.severity && (
                            <StatusPill tone="indigo" className="capitalize">
                              {p.severity}
                            </StatusPill>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          {isActive && (
                            <>
                              <PillButton
                                variant="success"
                                size="xs"
                                icon={<RotateCcw className="h-3 w-3" />}
                                onClick={() => {
                                  setModReason('');
                                  setActionPunishment({ pun: p, mode: 'pardon' });
                                }}
                              >
                                Revoke / Pardon
                              </PillButton>
                              <PillButton
                                variant="ghost"
                                size="xs"
                                icon={<Clock className="h-3 w-3" />}
                                onClick={() => {
                                  setModReason('');
                                  setActionPunishment({ pun: p, mode: 'duration' });
                                }}
                              >
                                Duration
                              </PillButton>
                            </>
                          )}
                          <PillButton
                            variant="ghost"
                            size="xs"
                            icon={<Plus className="h-3 w-3" />}
                            onClick={() => {
                              setModReason('');
                              setModEvUrl('');
                              setActionPunishment({ pun: p, mode: 'evidence' });
                            }}
                          >
                            Proof
                          </PillButton>
                        </div>
                      </div>

                      <p className="text-xs text-[#d6dbe6]">
                        {p.reason || (p.data as any)?.reason || 'No reason specified'}
                      </p>

                      <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-[#6c7486]">
                        <span>By: {p.issuerName || 'Console'}</span>
                        <span>Issued: {formatTimestamp(p.issued)}</span>
                        <span>
                          Duration:{' '}
                          {formatDurationMs(
                            p.duration ?? (p.data as any)?.duration,
                            !expMs && p.typeOrdinal !== 0,
                          )}
                        </span>
                      </div>

                      {Array.isArray(p.evidence) && p.evidence.length > 0 && (
                        <div className="rounded-xl bg-white/[0.025] p-2.5 space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#a1a8b8]">
                            Attached Proof ({p.evidence.length})
                          </div>
                          {p.evidence.map((ev, idx) => (
                            <div
                              key={idx}
                              className="flex items-center justify-between gap-2 text-xs text-[#d6dbe6]"
                            >
                              <span className="truncate">{ev.text || ev.fileName || ev.url}</span>
                              {ev.url && (
                                <a
                                  href={ev.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="font-mono text-[11px] text-indigo-400 hover:underline shrink-0"
                                >
                                  Open ↗
                                </a>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </GlassPanel>
                  );
                })
              )}
            </div>
          ) : activeTab === 'logs' ? (
            /* SCOPED MONOSPACE CHAT & COMMAND TERMINAL */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center rounded-full border border-white/[0.08] bg-white/[0.025] p-0.5">
                  {(['all', 'chat', 'command'] as const).map((k) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setLogKind(k)}
                      className={`rounded-full px-3 py-1 text-xs capitalize transition-colors cursor-pointer ${
                        logKind === k
                          ? 'bg-white/[0.1] text-white font-medium'
                          : 'text-[#6c7486] hover:text-white'
                      }`}
                    >
                      {k === 'all' ? 'All Logs' : k === 'chat' ? 'Chat' : 'Commands'}
                    </button>
                  ))}
                </div>
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#6c7486]" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Filter player messages or /commands…"
                    className="w-full rounded-full glass-input pl-8 pr-3 py-1.5 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#090c10] p-3 font-mono text-xs max-h-[58vh] overflow-y-auto space-y-1">
                {logsLoading ? (
                  <div className="py-10 text-center text-[#6c7486]">Loading logs…</div>
                ) : logs.length === 0 ? (
                  <div className="py-10 text-center text-[#6c7486]">
                    No chat or command logs recorded for this player.
                  </div>
                ) : (
                  logs.map((entry) => (
                    <button
                      key={`${entry.kind}-${entry.id}`}
                      type="button"
                      onClick={() => openLogContext(entry)}
                      className="w-full flex items-start gap-2.5 rounded-lg px-2 py-1 text-left hover:bg-white/[0.05] transition-colors cursor-pointer group"
                      title="Click to inspect ±20 surrounding server messages"
                    >
                      <span className="text-[#6c7486] shrink-0">
                        {formatTerminalClock(entry.timestamp)}
                      </span>
                      <span
                        className={`shrink-0 rounded px-1 text-[10px] uppercase ${
                          entry.kind === 'command'
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-indigo-500/15 text-indigo-300'
                        }`}
                      >
                        {entry.kind === 'command' ? 'CMD' : 'CHAT'}
                      </span>
                      {entry.server && (
                        <span className="text-[#6c7486] shrink-0">[{entry.server}]</span>
                      )}
                      <span className="text-[#e5e7eb] break-all flex-1">
                        {entry.kind === 'command' && !String(entry.content).startsWith('/')
                          ? `/${entry.content}`
                          : entry.content}
                      </span>
                      <span className="opacity-0 group-hover:opacity-100 text-[10px] text-indigo-400 shrink-0">
                        ±20 ctx
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          ) : activeTab === 'notes' ? (
            /* INTERNAL STAFF NOTES */
            <div className="space-y-4">
              <form onSubmit={handleAddNote} className="flex gap-2">
                <input
                  type="text"
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder="Write an internal moderator note on this player…"
                  className="flex-1 rounded-xl glass-input px-3.5 py-2 text-xs"
                />
                <PillButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={addingNote}
                  disabled={!newNote.trim()}
                  icon={<Plus className="h-3.5 w-3.5" />}
                >
                  Add Note
                </PillButton>
              </form>

              {!player?.notes || player.notes.length === 0 ? (
                <EmptyState
                  icon={<MessageSquare className="h-5 w-5" />}
                  title="No staff notes yet"
                  description="Leave internal context for other OrbitalSMP moderators."
                />
              ) : (
                <div className="space-y-2.5">
                  {[...player.notes]
                    .sort((a, b) => toMs(b.date) - toMs(a.date))
                    .map((n) => (
                      <GlassPanel key={n.id} className="p-3.5">
                        <p className="text-xs text-[#f4f5f7] leading-relaxed">{n.text}</p>
                        <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-[#6c7486]">
                          <span>{n.issuerName || 'Staff'}</span>
                          <span>{formatTimestamp(n.date)}</span>
                        </div>
                      </GlassPanel>
                    ))}
                </div>
              )}
            </div>
          ) : activeTab === 'tickets' ? (
            /* SCOPED TICKETS & REPORTS */
            <div className="space-y-2.5">
              {playerTickets.length === 0 ? (
                <EmptyState
                  icon={<Inbox className="h-5 w-5" />}
                  title="No tickets or reports"
                  description="Tickets created by or filed against this player appear here."
                />
              ) : (
                playerTickets.map((t: any) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      closeInspector();
                      navigate(`/tickets?id=${encodeURIComponent(t.id)}`);
                    }}
                    className="w-full rounded-2xl glass-surface p-3.5 text-left hover:bg-white/[0.05] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-indigo-300">
                          #{t.id}
                        </span>
                        <span className="truncate text-xs font-semibold text-white">
                          {t.subject}
                        </span>
                      </div>
                      <StatusPill
                        tone={
                          String(t.status).toLowerCase() === 'open' ? 'amber' : 'emerald'
                        }
                      >
                        {t.status}
                      </StatusPill>
                    </div>
                    <div className="mt-1.5 flex items-center gap-3 font-mono text-[11px] text-[#6c7486]">
                      <span className="uppercase">{t.type}</span>
                      <span>Creator: {t.creatorName || 'Unknown'}</span>
                      {t.reportedPlayer && <span>Reported: {t.reportedPlayer}</span>}
                      <span>{formatRelativeTime(t.created)}</span>
                    </div>
                  </button>
                ))
              )}
            </div>
          ) : (
            /* NAME HISTORY & REPLAYS */
            <div className="space-y-5">
              <GlassPanel className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                    Known Username History ({player?.usernames?.length || 0})
                  </h3>
                </div>
                <div className="space-y-1.5">
                  {(player?.usernames || []).map((u, idx) => (
                    <div
                      key={`${u.username}-${idx}`}
                      className="flex items-center justify-between rounded-xl bg-white/[0.025] px-3 py-2 text-xs"
                    >
                      <span className="font-mono font-medium text-white">{u.username}</span>
                      <span className="font-mono text-[11px] text-[#6c7486]">
                        {formatTimestamp(u.date)}
                      </span>
                    </div>
                  ))}
                </div>
                <form onSubmit={handleAddUsername} className="flex gap-2 pt-1">
                  <input
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="Record historical username alias…"
                    className="flex-1 rounded-xl glass-input px-3 py-1.5 font-mono text-xs"
                  />
                  <PillButton
                    type="submit"
                    variant="ghost"
                    size="sm"
                    disabled={!newUsername.trim()}
                    icon={<UserCheck className="h-3.5 w-3.5" />}
                  >
                    Add Alias
                  </PillButton>
                </form>
              </GlassPanel>

              <GlassPanel className="p-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-white mb-2">
                  Attached Replays ({replays.length})
                </h3>
                {replays.length === 0 ? (
                  <p className="text-xs text-[#6c7486]">
                    No .modlreplay captures attached to this player yet.
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {replays.map((rp: any) => (
                      <div
                        key={rp.id}
                        className="flex items-center justify-between rounded-xl bg-white/[0.025] px-3 py-2 text-xs"
                      >
                        <span className="font-mono text-white">{rp.id}</span>
                        <span className="text-[#6c7486]">{formatTimestamp(rp.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </GlassPanel>
            </div>
          )}
        </div>
      </aside>

      {/* Inline Punishment Action Modal (Revoke / Duration / Evidence) */}
      <Modal
        open={Boolean(actionPunishment)}
        onClose={() => setActionPunishment(null)}
        title={
          actionPunishment?.mode === 'pardon'
            ? 'Revoke / Pardon Punishment'
            : actionPunishment?.mode === 'duration'
              ? 'Modify Punishment Duration'
              : 'Attach Proof / Evidence'
        }
        subtitle={`Punishment #${actionPunishment?.pun.id} on ${player?.username || uuid}`}
        footer={
          <>
            <PillButton variant="ghost" size="sm" onClick={() => setActionPunishment(null)}>
              Cancel
            </PillButton>
            <PillButton
              variant={actionPunishment?.mode === 'pardon' ? 'success' : 'primary'}
              size="sm"
              loading={modBusy}
              onClick={handlePunishmentModSubmit}
            >
              {actionPunishment?.mode === 'pardon'
                ? 'Confirm Pardon'
                : actionPunishment?.mode === 'duration'
                  ? 'Save Duration'
                  : 'Attach Proof'}
            </PillButton>
          </>
        }
      >
        <div className="space-y-3">
          {actionPunishment?.mode === 'duration' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">New Duration</label>
                <input
                  type="number"
                  min={1}
                  value={modDurVal}
                  onChange={(e) => setModDurVal(Number(e.target.value))}
                  className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">Unit</label>
                <select
                  value={modDurUnit}
                  onChange={(e) => setModDurUnit(e.target.value as any)}
                  className="w-full rounded-xl glass-input px-3 py-2 text-xs bg-[#12161f]"
                >
                  <option value="minutes">minutes</option>
                  <option value="hours">hours</option>
                  <option value="days">days</option>
                </select>
              </div>
            </div>
          )}
          {actionPunishment?.mode === 'evidence' && (
            <div>
              <label className="block text-xs text-[#a1a8b8] mb-1">
                Evidence Link (optional)
              </label>
              <input
                type="url"
                value={modEvUrl}
                onChange={(e) => setModEvUrl(e.target.value)}
                placeholder="https://..."
                className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
              />
            </div>
          )}
          <div>
            <label className="block text-xs text-[#a1a8b8] mb-1">
              {actionPunishment?.mode === 'evidence' ? 'Evidence Description' : 'Reason'}
            </label>
            <textarea
              rows={3}
              value={modReason}
              onChange={(e) => setModReason(e.target.value)}
              placeholder={
                actionPunishment?.mode === 'pardon'
                  ? 'Appeal accepted / false positive…'
                  : 'Enter note or reason…'
              }
              className="w-full rounded-xl glass-input px-3 py-2 text-xs"
            />
          </div>
        </div>
      </Modal>

      {/* ±20 Surrounding Log Context Modal */}
      <Modal
        open={Boolean(contextEntries)}
        onClose={() => setContextEntries(null)}
        title="Surrounding Server Context (±20 Messages)"
        subtitle="Chronological chat & command window around selected log line"
        maxWidth="max-w-2xl"
      >
        <div className="rounded-xl border border-white/[0.08] bg-[#090c10] p-3 font-mono text-xs space-y-1 max-h-[55vh] overflow-y-auto">
          {contextEntries?.map((c) => {
            const isPivot = Math.abs(c.timestamp - contextPivotTs) < 500;
            return (
              <div
                key={`${c.kind}-${c.id}`}
                className={`flex items-start gap-2 rounded px-2 py-1 ${
                  isPivot ? 'bg-indigo-500/20 border border-indigo-400/35' : ''
                }`}
              >
                <span className="text-[#6c7486] shrink-0">
                  {formatTerminalClock(c.timestamp)}
                </span>
                <span className="font-semibold text-indigo-300 shrink-0">
                  {c.username}:
                </span>
                <span className="text-[#e5e7eb] break-all">{c.content}</span>
              </div>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}
