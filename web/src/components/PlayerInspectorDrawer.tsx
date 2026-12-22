import { useOverlay, exitOverlay } from '../lib/overlay';
import { previewStep, useReview } from '../lib/review';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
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
  shortUuid,
  toMs,
} from '../lib/format';
import type {
  DurationDetail,
  PlayerDetail,
  PlayerPunishment,
  PunishmentType,
  TerminalLogEntry,
} from '../lib/types';
import {
  GlassCheckbox,
  GlassSelect,
  SegmentedControl,
} from './ui/Controls';
import { EvidenceGallery, EvidenceUploader, type UploadedEvidenceFile } from './ui/EvidenceUploader';
import { PillButton } from './ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  Modal,
  RiskBadge,
  StatusPill,
} from './ui/Primitives';

const CUSTOM_UNIT_OPTIONS = [
  { value: 'minutes' as const, label: 'Minutes' },
  { value: 'hours' as const, label: 'Hours' },
  { value: 'days' as const, label: 'Days' },
  { value: 'permanent' as const, label: 'Permanent' },
];

const MOD_DURATION_UNIT_OPTIONS = [
  { value: 'minutes' as const, label: 'Minutes' },
  { value: 'hours' as const, label: 'Hours' },
  { value: 'days' as const, label: 'Days' },
];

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

type PunishCategoryKey = 'Social' | 'Gameplay' | 'Administrative';

function categoryForOrdinal(ordinal: number, types: PunishmentType[]): PunishCategoryKey {
  const found = types.find((t) => t.ordinal === ordinal);
  if (!found) {
    if (ordinal <= 5) return 'Administrative';
    if (ordinal <= 11) return 'Social';
    return 'Gameplay';
  }
  if (found.category === 'Administrative' || found.ordinal <= 5) return 'Administrative';
  if (found.category === 'Gameplay') return 'Gameplay';
  return 'Social';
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
  const [punishCat, setPunishCat] = useState<PunishCategoryKey>('Social');
  const [severity, setSeverity] = useState<'low' | 'regular' | 'severe'>('regular');
  const [reason, setReason] = useState('');
  const [evidenceText, setEvidenceText] = useState('');
  const [upload, setUpload] = useState<UploadedEvidenceFile>();
  const fileInfo = (url: string) => upload && url === (upload.relativeUrl || upload.url)
    ? { fileName: upload.fileName, fileType: upload.contentType, fileSize: upload.size } : {};
  const [evidenceUrl, setEvidenceUrl] = useState('');
  const [attachTicketId, setAttachTicketId] = useState('');
  const [customVal, setCustomVal] = useState<number>(24);
  const [customUnit, setCustomUnit] = useState<'minutes' | 'hours' | 'days' | 'permanent'>('hours');
  const [silent, setSilent] = useState(false);
  const [blockAlts, setBlockAlts] = useState(false);
  const [wipeStats, setWipeStats] = useState(false);
  const [revision, rescan] = useState(0);
  const review = useReview(uuid, activeTab === 'punish' ? selectedOrdinal : undefined, realtimeTick + revision);
  const linkedAccounts = review?.data?.linkedAccounts ?? [];
  const preview = review?.data?.preview;
  const [cascade, setCascade] = useState<string[]>([]);
  const [confirmCascade, setConfirmCascade] = useState(false);
  const targets = linkedAccounts.filter(alt => cascade.includes(alt.minecraftUuid));
  const eligible = linkedAccounts.filter(alt => alt.directIps > 0 &&
    (selectedOrdinal === 1 ? !alt.activeMutes : selectedOrdinal === 2 && !alt.activeBans));
  useEffect(() => {
    setCascade([]);
    setBlockAlts(false);
    setWipeStats(false);
    setConfirmCascade(false);
  }, [selectedOrdinal]);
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
    setEvidenceText(inspector.evidence ?? '');
    setSeverity(inspector.severity === 'severe' ? 'severe' : inspector.severity === 'low' ? 'low' : 'regular');
    if (inspector.attachTicketId !== undefined) {
      setAttachTicketId(inspector.attachTicketId || '');
    }
    if (inspector.preselectOrdinal !== undefined) {
      setSelectedOrdinal(inspector.preselectOrdinal);
      setPunishCat(categoryForOrdinal(inspector.preselectOrdinal, punishmentTypes));
    }
    if (inspector.prefillReason !== undefined) {
      setReason(inspector.prefillReason || '');
    }
  }, [inspector]);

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
        status: { social: rawDetail.social, gameplay: rawDetail.gameplay,
          socialPoints: rawDetail.socialPoints, gameplayPoints: rawDetail.gameplayPoints },
        username: latestName,
        firstSeen,
        lastSeen,
        totalPlaytimeSeconds:
          rawDetail?.totalPlaytimeSeconds ??
          rawDetail?.playtimeSeconds ??
          (typeof rawDetail?.playtimeHours === 'number'
            ? Math.round(rawDetail.playtimeHours * 3600)
            : 0),
      };
      setPlayer(detail);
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

  const dismiss = () => exitOverlay(layer.current, closeInspector);
  const layer = useOverlay<HTMLElement>(!!uuid, dismiss);

  const groupedTypes = useMemo(() => {
    const admin = punishmentTypes
      .filter((t) => t.category === 'Administrative' || t.ordinal <= 5)
      .sort((a, b) => a.ordinal - b.ordinal);
    const social = punishmentTypes
      .filter((t) => t.category === 'Social' && t.ordinal > 5)
      .sort((a, b) => a.ordinal - b.ordinal);
    const gameplay = punishmentTypes
      .filter((t) => t.category === 'Gameplay' && t.ordinal > 5)
      .sort((a, b) => a.ordinal - b.ordinal);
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

  const activePunishList =
    punishCat === 'Social'
      ? groupedTypes.social
      : punishCat === 'Gameplay'
        ? groupedTypes.gameplay
        : groupedTypes.admin;

  const handleSelectPunishCat = (cat: PunishCategoryKey) => {
    setPunishCat(cat);
    const list =
      cat === 'Social'
        ? groupedTypes.social
        : cat === 'Gameplay'
          ? groupedTypes.gameplay
          : groupedTypes.admin;
    if (list.length > 0 && !list.some((x) => x.ordinal === selectedOrdinal)) {
      setSelectedOrdinal(list[0].ordinal);
    }
  };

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
      if (res.success === false) throw new Error(res.message || "Linkage scan failed");
      rescan(v => v + 1);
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
          ...fileInfo(evidenceUrl),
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
          cascade,
          altBlocking: blockAlts,
          wipeAfterExpiry: wipeStats,
        },
      };
      if (durationMs !== undefined) {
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
          : 'Saved for Minecraft sync',
        tone: 'success',
      });
      setReason('');
      setCascade([]);
      setConfirmCascade(false);
      setAttachTicketId('');
      setEvidenceText('');
      setEvidenceUrl('');
      rescan(v => v + 1);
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
              reason: modReason.trim() || 'Revoked via Orbital Control',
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
              reason: modReason.trim() || 'Modified duration via Orbital Control',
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
            url: modEvUrl.trim() || undefined,
            ...fileInfo(modEvUrl),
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
      rescan(v => v + 1);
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
    { id: 'names', label: 'Aliases', icon: <FileText className="h-3.5 w-3.5" /> },
  ];

  const sortedPunishments = (player?.punishments || []).map(p => ({
    ...p, ...review?.data?.history?.[p.id]
  })).sort(
    (a, b) => toMs(b.issued) - toMs(a.issued),
  );
  const latestIp =
    player?.ipAddresses && player.ipAddresses.length > 0
      ? player.ipAddresses[player.ipAddresses.length - 1]
      : undefined;

  const effectiveSpecLabel = (() => {
    if (!selectedType) return '';
    if (selectedType.durations || selectedType.singleSeverityDurations) {
      const step = previewStep(preview, severity);
      return step ? step.durationFormatted + ' · ' + step.punishmentType : 'Checking…';
    }
    if (
      selectedType.ordinal === 1 ||
      selectedType.ordinal === 2 ||
      selectedType.ordinal === 4
    ) {
      return customUnit === 'permanent'
        ? 'Permanent'
        : `${customVal} ${customUnit}`;
    }
    if (selectedType.ordinal === 0) return 'Instant Kick';
    if (selectedType.ordinal === 5) return 'Permanent Blacklist';
    return 'Permanent Restriction';
  })();

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <div
        className="fixed inset-0 bg-black/62 backdrop-blur-[2px]"
        onClick={dismiss}
      />

      <aside ref={layer} tabIndex={-1} data-overlay="60" role="dialog" aria-modal="true" aria-label="Player inspector" className="relative z-10 flex h-full w-full max-w-3xl flex-col glass-surface-elevated border-l border-white/[0.09] animate-slide-in-right">
        {/* Top Player Header */}
        <div className="border-b border-white/[0.075] px-6 pt-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-3.5 min-w-0">
              <McAvatar
                uuid={player?.minecraftUuid || uuid}
                username={player?.username}
                size={48}
                online={isOnline}
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate text-[17px] font-semibold tracking-tight text-white">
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
                  {bedrock && <StatusPill tone="indigo">Bedrock</StatusPill>}
                </div>

                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={handleCopyUuid}
                    className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#8e96a8] hover:text-white transition-colors cursor-pointer"
                    title="Copy full Minecraft UUID"
                  >
                    <span>{player?.minecraftUuid || uuid}</span>
                    {copiedUuid ? (
                      <Check className="h-3 w-3 text-emerald-400" />
                    ) : (
                      <Copy className="h-3 w-3 opacity-60" />
                    )}
                  </button>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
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
                onClick={dismiss}
                className="rounded-lg p-1.5 text-[#8993a8] hover:bg-white/[0.07] hover:text-white transition-colors cursor-pointer"
                aria-label="Close Inspector"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Flush Single-Row Underline Tab Bar (Zero Horizontal Scrollbar) */}
          <div className="mt-4 -mb-px flex items-center gap-1 overflow-x-auto no-scrollbar">
            {tabs.map((t) => {
              const active = activeTab === t.id;
              const isPunish = t.id === 'punish';
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`relative flex items-center gap-1.5 px-2.5 py-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    active
                      ? isPunish
                        ? 'text-red-300'
                        : 'text-white'
                      : 'text-[#8e96a8] hover:text-[#e6e9ef]'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                  {typeof t.count === 'number' && t.count > 0 && (
                    <span className="font-mono text-[10.5px] text-[#8993a8] tabular-nums">
                      {t.count}
                    </span>
                  )}
                  {active && (
                    <span
                      className={`absolute inset-x-2 bottom-0 h-[2px] rounded-t-full ${
                        isPunish ? 'bg-red-400' : 'bg-indigo-400'
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {loading && !player ? (
            <div className="py-16 text-center text-xs text-[#8993a8]">
              Loading player telemetry…
            </div>
          ) : activeTab === 'overview' ? (
            <div className="space-y-4">
              {/* Unified Candel 1px Hairline Telemetry Matrix (Skin Pedestal + 2x2 Metrics) */}
              <GlassPanel className="overflow-hidden">
                <div className="hairline-matrix grid grid-cols-1 sm:grid-cols-[138px_1fr]">
                  <div className="hairline-cell flex flex-col items-center justify-center p-4 bg-gradient-to-b from-indigo-500/[0.05] to-transparent">
                    <McAvatar
                      uuid={player?.minecraftUuid || uuid}
                      username={player?.username}
                      size={64}
                      body
                    />
                    <span className="mt-2 font-mono text-[10px] uppercase tracking-wider text-[#8993a8]">
                      Skin Model
                    </span>
                  </div>

                  <div className="hairline-matrix grid grid-cols-2">
                    <div className="hairline-cell p-4">
                      <div className="text-[11px] font-medium text-[#8993a8]">
                        Total Playtime
                      </div>
                      <div className="mt-1 font-mono text-base font-semibold text-white tabular-nums">
                        {formatPlaytime(
                          player?.totalPlaytimeSeconds ??
                            (player?.data as any)?.totalPlaytimeSeconds,
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-[#8993a8]">
                        Last server:{' '}
                        <span className="text-[#98a0b3]">
                          {player?.lastServer || (player?.data as any)?.lastServer || 'lobby'}
                        </span>
                      </div>
                    </div>

                    <div className="hairline-cell p-4">
                      <div className="text-[11px] font-medium text-[#8993a8]">Last Seen</div>
                      <div className="mt-1 font-mono text-base font-semibold text-white tabular-nums">
                        {formatRelativeTime(player?.lastSeen || player?.lastLogin)}
                      </div>
                      <div className="mt-1 font-mono text-[10.5px] text-[#8993a8]">
                        First: {formatTimestamp(player?.firstSeen)}
                      </div>
                    </div>

                    <div className="hairline-cell p-4">
                      <div className="text-[11px] font-medium text-[#8993a8]">
                        Geo & Network
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-white">
                        <Globe className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                        <span className="truncate">
                          {latestIp?.country ||
                            ((player?.data as any)?.country as string) ||
                            'Unknown'}
                        </span>
                        {latestIp?.region && (
                          <span className="truncate text-xs font-normal text-[#98a0b3]">
                            ({latestIp.region})
                          </span>
                        )}
                      </div>
                      <div className="mt-1 truncate font-mono text-[10.5px] text-[#8993a8]">
                        {latestIp?.asn || ((player?.data as any)?.asn as string) || 'ASN N/A'}
                      </div>
                    </div>

                    <div className="hairline-cell p-4">
                      <div className="text-[11px] font-medium text-[#8993a8]">
                        Connection Standing
                      </div>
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
                      <div className="mt-1.5 font-mono text-[10.5px] text-[#8993a8]">
                        {player?.ipAddresses?.length || 0} recorded IP(s)
                      </div>
                    </div>
                  </div>
                </div>
              </GlassPanel>

              {/* Linked Alt Accounts Section (Borderless Divide List) */}
              <GlassPanel className="overflow-hidden">
                <div className="flex items-center justify-between gap-3 border-b border-white/[0.065] px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Link2 className="h-3.5 w-3.5 text-indigo-400" />
                    <h3 className="text-xs font-semibold text-white">
                      Linked Alt Accounts
                    </h3>
                    <span className="font-mono text-[11px] text-[#8993a8] tabular-nums">
                      {linkedAccounts.length || player?.linkedAccounts?.length || 0}
                    </span>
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
                  <p className="px-4 py-3.5 text-xs text-[#8993a8]">
                    {review?.error || (review ? 'No linked accounts. Scan recent logins for shared addresses.' : 'Checking shared addresses…')}
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.055]">
                    {linkedAccounts.map((alt: any) => {
                      const altUuid = String(alt.minecraftUuid || alt.uuid || alt);
                      const altName = alt.username || alt.currentUsername || shortUuid(altUuid);
                      return (
                        <button
                          key={altUuid}
                          type="button"
                          onClick={() => openInspector(altUuid, 'overview')}
                          className="w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <McAvatar uuid={altUuid} username={altName} size={26} />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-white">
                                {altName}
                              </div>
                              <div
                                className="font-mono text-[10.5px] text-[#8993a8]"
                                title={altUuid}
                              >
                                {alt.sharedIps} shared {alt.sharedIps === 1 ? 'IP' : 'IPs'} · {alt.risk} risk{alt.activeMutes ? " · muted" : ""}
                              </div>
                            </div>
                          </div>
                          {alt.activeBans > 0 ? (
                            <StatusPill tone="crimson">Active Ban</StatusPill>
                          ) : (
                            <span className="text-[11px] text-[#8993a8]">Inspect →</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </GlassPanel>

              {/* IP Telemetry Table (Borderless Divide List) */}
              {Array.isArray(player?.ipAddresses) && player.ipAddresses.length > 0 && (
                <GlassPanel className="overflow-hidden">
                  <div className="border-b border-white/[0.065] px-4 py-3">
                    <h3 className="text-xs font-semibold text-white">
                      IP Session Telemetry
                    </h3>
                  </div>
                  <div className="divide-y divide-white/[0.055]">
                    {player.ipAddresses
                      .slice(-6)
                      .reverse()
                      .map((ip, idx) => (
                        <div
                          key={`${ip.ipAddress}-${idx}`}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="font-mono text-[#f4f5f7] tabular-nums">
                              {ip.ipAddress}
                            </span>
                            {ip.country && (
                              <span className="text-[#98a0b3]">{ip.country}</span>
                            )}
                            {ip.proxy && <StatusPill tone="crimson">Proxy</StatusPill>}
                          </div>
                          <span className="font-mono text-[11px] text-[#8993a8] tabular-nums">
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
            /* ABOVE-THE-FOLD 1-CLICK TRIAGE PUNISH WORKFLOW */
            <div className="space-y-4">
              {attachTicketId && (
                <div className="flex items-center justify-between rounded-xl border-l-2 border-l-indigo-400 glass-well px-3.5 py-2 text-xs text-indigo-200">
                  <span>
                    Linking sanction to report ticket{' '}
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

              {/* Category Switcher + Compact 6-Item Offense Grid */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-[#98a0b3]">
                    Sanction Category
                  </span>
                  <SegmentedControl
                    size="xs"
                    value={punishCat}
                    onChange={handleSelectPunishCat}
                    items={[
                      {
                        value: 'Social',
                        label: 'Chat & Social',
                        count: groupedTypes.social.length,
                        dotColor: 'bg-blue-400',
                      },
                      {
                        value: 'Gameplay',
                        label: 'Game & Account',
                        count: groupedTypes.gameplay.length,
                        dotColor: 'bg-amber-400',
                      },
                      {
                        value: 'Administrative',
                        label: 'Administrative',
                        count: groupedTypes.admin.length,
                        dotColor: 'bg-red-400',
                      },
                    ]}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {activePunishList.map((pt) => {
                    const selected = pt.ordinal === selectedOrdinal;
                    return (
                      <button
                        key={pt.ordinal}
                        type="button"
                        onClick={() => setSelectedOrdinal(pt.ordinal)}
                        className={`rounded-xl border px-3 py-2.5 text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-indigo-400/60 bg-indigo-500/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                            : 'border-white/[0.065] bg-white/[0.024] hover:bg-white/[0.045] hover:border-white/[0.12]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span className="truncate text-xs font-semibold text-white">
                            {pt.name}
                          </span>
                          <span className="font-mono text-[10px] text-[#8993a8] tabular-nums">
                            #{pt.ordinal}
                          </span>
                        </div>
                        {pt.staffDescription && (
                          <p className="mt-0.5 line-clamp-1 text-[10.5px] text-[#8e96a8]">
                            {pt.staffDescription}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Escalation Preview + Reason & Evidence */}
              {selectedType && (
                <GlassPanel className="p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold text-white">
                        {selectedType.name}
                      </span>
                      <StatusPill
                        tone={
                          currentOffenseTier === 'habitual'
                            ? 'crimson'
                            : currentOffenseTier === 'medium'
                              ? 'amber'
                              : 'emerald'
                        }
                      >
                        {currentOffenseTier === 'first'
                          ? 'First tier'
                          : currentOffenseTier === 'medium'
                            ? 'Medium Tier'
                            : 'Habitual Tier'}
                      </StatusPill>
                    </div>
                    {selectedType.points && !selectedType.singleSeverityPunishment && (
                      <span className="font-mono text-[11px] text-[#98a0b3] tabular-nums">
                        +{selectedType.points[severity] ?? 0} offender pts
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs text-slate-400" aria-live="polite">
                    {preview ? <><b className="text-indigo-200">{preview.priorOffenses} prior {preview.priorOffenses === 1 ? 'offense' : 'offenses'} of this type</b>
                      {preview.queued > 0 && <span>{preview.queued} queued</span>}
                      <span>· Excludes pardons and rollbacks</span></> : review?.error || 'Checking history…'}
                  </div>
                  {linkedAccounts.some(a => a.activeBans > 0) && <p className="text-xs text-red-300">Banned linked accounts · {linkedAccounts.filter(a => a.activeBans).map(a => a.username).join(', ')}</p>}
                  {selectedType.durations && !selectedType.singleSeverityPunishment ? (
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-4 gap-2 text-[10.5px] font-mono text-[#8993a8] px-2.5">
                        <span>Severity</span>
                        <span
                          className={
                            currentOffenseTier === 'first' ? 'text-emerald-300 font-semibold' : ''
                          }
                        >
                          First tier
                        </span>
                        <span
                          className={
                            currentOffenseTier === 'medium' ? 'text-amber-300 font-semibold' : ''
                          }
                        >
                          Medium
                        </span>
                        <span
                          className={
                            currentOffenseTier === 'habitual' ? 'text-red-300 font-semibold' : ''
                          }
                        >
                          Habitual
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
                            className={`w-full grid grid-cols-4 items-center gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-all cursor-pointer ${
                              activeSev
                                ? 'border-indigo-400/50 bg-indigo-500/14 text-white'
                                : 'border-transparent glass-well text-[#98a0b3] hover:bg-white/[0.045]'
                            }`}
                          >
                            <span className="font-medium capitalize">{sevKey}</span>
                            {(['first', 'medium', 'habitual'] as const).map((tier) => {
                              const highlight = activeSev && currentOffenseTier === tier;
                              return (
                                <span
                                  key={tier}
                                  className={`font-mono text-[11px] tabular-nums ${
                                    highlight
                                      ? 'rounded-[5px] bg-amber-400/20 px-1.5 py-0.5 font-semibold text-amber-200 border border-amber-400/35 w-fit'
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
                  ) : selectedType.ordinal === 1 ||
                    selectedType.ordinal === 2 ||
                    selectedType.ordinal === 4 ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[11px] text-[#98a0b3] mb-1">
                          Duration Value
                        </label>
                        <input
                          type="number"
                          min={1}
                          disabled={customUnit === 'permanent'}
                          value={customVal}
                          onChange={(e) => setCustomVal(Number(e.target.value))}
                          className="w-full h-8 rounded-lg glass-input px-3 font-mono text-xs disabled:opacity-45"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-[#98a0b3] mb-1">
                          Duration Unit
                        </label>
                        <GlassSelect
                          value={customUnit}
                          onChange={setCustomUnit}
                          options={CUSTOM_UNIT_OPTIONS}
                          size="sm"
                          className="w-full"
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg glass-well px-3 py-2 text-xs text-[#98a0b3]">
                      {selectedType.ordinal === 0
                        ? 'Instant disconnect from the active Minecraft server.'
                        : selectedType.ordinal === 5
                          ? 'Permanent network blacklist across player & linked accounts.'
                          : 'Single-severity permanent restriction until resolved or appealed.'}
                    </div>
                  )}

                  {/* Reason & Evidence Inputs */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-[#98a0b3] mb-1">
                        Player-Facing Reason
                      </label>
                      <input
                        type="text"
                        value={reason}
                        onChange={(e) => setReason(e.target.value)}
                        placeholder={
                          selectedType.playerDescription || `Reason for ${selectedType.name}…`
                        }
                        className="w-full h-8 rounded-lg glass-input px-3 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-[#98a0b3] mb-1">
                        Internal Proof Note
                      </label>
                      <input
                        type="text"
                        value={evidenceText}
                        onChange={(e) => setEvidenceText(e.target.value)}
                        placeholder="Chat snippet, clip note, anticheat flag…"
                        className="w-full h-8 rounded-lg glass-input px-3 text-xs"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-[#98a0b3] mb-1">
                      Evidence Attachment (Drop file, Paste Ctrl+V, or URL)
                    </label>
                    <EvidenceUploader
                      uploadType="evidence"
                      compact
                      value={evidenceUrl}
                      onChange={setEvidenceUrl}
                      onUploaded={(file) => {
                  setUpload(file);
                        if (!evidenceText.trim()) setEvidenceText(file.fileName);
                      }}
                    />
                  </div>

                  {eligible.length > 0 && (
                    <div className="space-y-2 border-t border-white/10 pt-3">
                      <h4 className="text-xs font-semibold">Include linked accounts</h4>
                      <p className="text-xs text-slate-400">A shared IP can belong to a household. Review each account before including it.</p>
                      {eligible.map(alt => <GlassCheckbox key={alt.minecraftUuid}
                        label={alt.username + ' · ' + alt.sharedIps + (alt.sharedIps === 1 ? ' shared IP · ' : ' shared IPs · ') + alt.risk + ' risk'}
                        checked={cascade.includes(alt.minecraftUuid)}
                        onChange={on => setCascade(ids => on ? [...ids, alt.minecraftUuid] : ids.filter(id => id !== alt.minecraftUuid))} />)}
                    </div>
                  )}
                  {/* Enforcement Flags */}
                  <div className="flex flex-wrap items-center gap-5 pt-0.5">
                    <GlassCheckbox
                      checked={silent}
                      onChange={setSilent}
                      label="Silent broadcast"
                    />
                    {selectedType.canBeAltBlocking && (
                      <GlassCheckbox
                        checked={blockAlts}
                        onChange={setBlockAlts}
                        label="Block alt IPs"
                      />
                    )}
                    {selectedType.canBeStatWiping && (
                      <GlassCheckbox
                        checked={wipeStats}
                        onChange={setWipeStats}
                        label="Flag stat wipe"
                      />
                    )}
                  </div>
                </GlassPanel>
              )}
            </div>
          ) : activeTab === 'history' ? (
            /* PUNISHMENT TIMELINE + INLINE REVOKE / MODIFY / PROOF */
            <div className="space-y-2.5">
              {sortedPunishments.length === 0 ? (
                <EmptyState
                  icon={<Shield className="h-5 w-5 text-emerald-400" />}
                  title="Clean Moderation Record"
                  description="This player has no recorded sanctions on OrbitalSMP."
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
                          <span className="font-mono text-[11px] text-[#8993a8]">
                            #{p.id}
                          </span>
                          {isPardoned ? (
                            <StatusPill tone="neutral">Revoked</StatusPill>
                          ) : p.unstarted ? <StatusPill tone="amber">Queued</StatusPill> : isActive ? (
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
                                Pardon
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

                      <div className="flex flex-wrap items-center gap-4 font-mono text-[11px] text-[#8993a8] tabular-nums">
                        <span>By: {p.issuerName || 'Console'}</span>
                        <span>Issued: {formatTimestamp(p.issued)}</span>
                        <span>
                          Duration:{' '}
                          {formatDurationMs(
                            p.duration ?? (p.data as any)?.duration,
                            !expMs && p.duration == null && p.typeOrdinal !== 0,
                          )}
                        </span>
                      </div>

                      {Array.isArray(p.evidence) && p.evidence.length > 0 && (
                        <div className="rounded-xl glass-well p-2.5 space-y-2">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#98a0b3]">
                            Attached Proof ({p.evidence.length})
                          </div>
                          <EvidenceGallery items={p.evidence} />
                        </div>
                      )}
                    </GlassPanel>
                  );
                })
              )}
            </div>
          ) : activeTab === 'logs' ? (
            /* SCOPED MONOSPACE CHAT & COMMAND TERMINAL */
            <div className="rounded-2xl border border-white/[0.075] bg-[#07090d] overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.065] bg-[#0b0e15] px-3.5 py-2.5">
                <SegmentedControl
                  size="xs"
                  value={logKind}
                  onChange={setLogKind}
                  items={[
                    { value: 'all', label: 'All Logs' },
                    { value: 'chat', label: 'Chat' },
                    { value: 'command', label: 'Commands' },
                  ]}
                />
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8993a8]" />
                  <input
                    type="text"
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                    placeholder="Filter player messages or /commands…"
                    className="w-full h-7 rounded-lg glass-input pl-8 pr-3 font-mono text-xs"
                  />
                </div>
              </div>

              <div className="p-2.5 font-mono text-xs max-h-[58vh] overflow-y-auto space-y-0.5">
                {logsLoading ? (
                  <div className="py-10 text-center text-[#8993a8]">Loading logs…</div>
                ) : logs.length === 0 ? (
                  <div className="py-10 text-center text-[#8993a8]">
                    No chat or command logs recorded for this player.
                  </div>
                ) : (
                  logs.map((entry) => (
                    <button
                      key={`${entry.kind}-${entry.id}`}
                      type="button"
                      onClick={() => openLogContext(entry)}
                      className="w-full flex items-start gap-2.5 rounded-md px-2 py-1 text-left hover:bg-white/[0.045] transition-colors cursor-pointer group"
                      title="Click to inspect ±20 surrounding server messages"
                    >
                      <span className="text-[#8993a8] shrink-0 tabular-nums">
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
                        <span className="text-[#8993a8] shrink-0">[{entry.server}]</span>
                      )}
                      <span className="text-[#e6e9ef] break-all flex-1">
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
                  className="flex-1 h-9 rounded-xl glass-input px-3.5 text-xs"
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
                  description="Leave internal context for fellow OrbitalSMP moderators."
                />
              ) : (
                <GlassPanel className="divide-y divide-white/[0.055] overflow-hidden">
                  {[...player.notes]
                    .sort((a, b) => toMs(b.date) - toMs(a.date))
                    .map((n) => (
                      <div key={n.id} className="p-4">
                        <p className="text-xs text-[#f4f5f7] leading-relaxed">{n.text}</p>
                        <div className="mt-2 flex items-center justify-between font-mono text-[10.5px] text-[#8993a8] tabular-nums">
                          <span>{n.issuerName || 'Staff'}</span>
                          <span>{formatTimestamp(n.date)}</span>
                        </div>
                      </div>
                    ))}
                </GlassPanel>
              )}
            </div>
          ) : activeTab === 'tickets' ? (
            /* SCOPED TICKETS & REPORTS */
            <div>
              {playerTickets.length === 0 ? (
                <EmptyState
                  icon={<Inbox className="h-5 w-5" />}
                  title="No tickets or reports"
                  description="Tickets created by or filed against this player appear here."
                />
              ) : (
                <GlassPanel className="divide-y divide-white/[0.055] overflow-hidden">
                  {playerTickets.map((t: any) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        closeInspector();
                        navigate(`/tickets?id=${encodeURIComponent(t.id)}`);
                      }}
                      className="w-full px-4 py-3 text-left hover:bg-white/[0.035] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-xs font-semibold text-indigo-300">
                            #{t.id}
                          </span>
                          <span className="truncate text-xs font-medium text-white">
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
                      <div className="mt-1 flex items-center gap-3 font-mono text-[11px] text-[#8993a8]">
                        <span className="uppercase">{t.type}</span>
                        <span>Creator: {t.creatorName || 'Unknown'}</span>
                        {t.reportedPlayer && <span>Reported: {t.reportedPlayer}</span>}
                        <span>{formatRelativeTime(t.created)}</span>
                      </div>
                    </button>
                  ))}
                </GlassPanel>
              )}
            </div>
          ) : (
            /* NAME HISTORY & REPLAYS */
            <div className="space-y-4">
              <GlassPanel className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-white/[0.065] px-4 py-3">
                  <h3 className="text-xs font-semibold text-white">
                    Known Username History
                  </h3>
                  <span className="font-mono text-[11px] text-[#8993a8] tabular-nums">
                    {player?.usernames?.length || 0}
                  </span>
                </div>
                <div className="divide-y divide-white/[0.055]">
                  {(player?.usernames || []).map((u, idx) => (
                    <div
                      key={`${u.username}-${idx}`}
                      className="flex items-center justify-between px-4 py-2.5 text-xs"
                    >
                      <span className="font-mono font-medium text-white">{u.username}</span>
                      <span className="font-mono text-[11px] text-[#8993a8] tabular-nums">
                        {formatTimestamp(u.date)}
                      </span>
                    </div>
                  ))}
                </div>
                <form
                  onSubmit={handleAddUsername}
                  className="flex gap-2 border-t border-white/[0.065] bg-white/[0.015] p-3"
                >
                  <input
                    type="text"
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="Record historical username alias…"
                    className="flex-1 h-8 rounded-lg glass-input px-3 font-mono text-xs"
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

              <GlassPanel className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-white/[0.065] px-4 py-3">
                  <h3 className="text-xs font-semibold text-white">Attached Replays</h3>
                  <span className="font-mono text-[11px] text-[#8993a8] tabular-nums">
                    {replays.length}
                  </span>
                </div>
                {replays.length === 0 ? (
                  <p className="px-4 py-3.5 text-xs text-[#8993a8]">
                    No replay captures attached to this player yet.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.055]">
                    {replays.map((rp: any) => (
                      <div
                        key={rp.id}
                        className="flex items-center justify-between px-4 py-2.5 text-xs"
                      >
                        <a className="truncate text-indigo-300 hover:underline" href={rp.url} target="_blank" rel="noreferrer">{rp.name || rp.id}</a>
                        <span className="font-mono text-[#8993a8] tabular-nums">
                          {formatTimestamp(rp.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </GlassPanel>
            </div>
          )}
        </div>

        {/* Pinned Sticky Enforcement Footer on Punish Tab (Zero Scrolling Required!) */}
        {activeTab === 'punish' && selectedType && (
          <div className="flex items-center justify-between gap-3 border-t border-white/[0.08] bg-[#0d1119]/95 px-6 py-3.5 backdrop-blur-md">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <span className="truncate">{selectedType.name}</span>
                <span className="text-[#8993a8]">·</span>
                <span className="font-mono text-amber-300 tabular-nums">
                  {effectiveSpecLabel}
                </span>
              </div>
              <div className="truncate text-[11px] text-[#8993a8]">
                Target: <span className="text-[#98a0b3]">{player?.username || shortUuid(uuid)}</span>
                {silent ? ' · Silent' : ''}
                {blockAlts ? ' · Alt-IP Block' : ''}
              </div>
            </div>

            <PillButton
              variant="danger"
              size="md"
              loading={issuingPunishment}
              icon={<Gavel className="h-3.5 w-3.5" />}
              disabled={!preview || !player || cascade.length !== targets.length}
              onClick={() => cascade.length ? setConfirmCascade(true) : handleIssuePunishment()}
            >
              {cascade.length ? 'Review ' + (targets.length + 1) + ' accounts' : 'Issue ' + selectedType.name}
            </PillButton>
          </div>
        )}
      </aside>

      <Modal open={confirmCascade} onClose={() => setConfirmCascade(false)}
        title={selectedType?.name + ' · ' + effectiveSpecLabel}
        subtitle="All listed accounts receive the same duration, reason and evidence. Stat wipes and alt blocking only affect the primary player."
        footer={<><PillButton onClick={() => setConfirmCascade(false)}>Cancel</PillButton>
          <PillButton loading={issuingPunishment} disabled={targets.length !== cascade.length || !targets.length}
            variant="danger" onClick={handleIssuePunishment}>Confirm for {targets.length + 1} accounts</PillButton></>}>
        <p className="text-sm font-semibold">{player?.username} · Primary</p>
        {targets.map(alt => <p key={alt.minecraftUuid} className="mt-2 text-sm">{alt.username} · {alt.sharedIps} shared {alt.sharedIps === 1 ? 'IP' : 'IPs'}</p>)}
      </Modal>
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
                <label className="block text-xs text-[#98a0b3] mb-1">New Duration</label>
                <input
                  type="number"
                  min={1}
                  value={modDurVal}
                  onChange={(e) => setModDurVal(Number(e.target.value))}
                  className="w-full h-9 rounded-xl glass-input px-3 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#98a0b3] mb-1">Unit</label>
                <GlassSelect
                  value={modDurUnit}
                  onChange={setModDurUnit}
                  options={MOD_DURATION_UNIT_OPTIONS}
                  size="md"
                  className="w-full"
                />
              </div>
            </div>
          )}
          {actionPunishment?.mode === 'evidence' && (
            <div>
              <label className="block text-xs text-[#98a0b3] mb-1">
                Evidence Screenshot / Clip / URL (Drop file or Ctrl+V paste)
              </label>
              <EvidenceUploader
                uploadType="evidence"
                value={modEvUrl}
                onChange={setModEvUrl}
                onUploaded={(file) => {
                  setUpload(file);
                  if (!modReason.trim()) setModReason(file.fileName);
                }}
              />
            </div>
          )}
          <div>
            <label className="block text-xs text-[#98a0b3] mb-1">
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
        <div className="rounded-xl border border-white/[0.075] bg-[#07090d] p-3 font-mono text-xs space-y-1 max-h-[55vh] overflow-y-auto">
          {contextEntries?.map((c) => {
            const isPivot = Math.abs(c.timestamp - contextPivotTs) < 500;
            return (
              <div
                key={`${c.kind}-${c.id}`}
                className={`flex items-start gap-2 rounded px-2 py-1 ${
                  isPivot ? 'bg-indigo-500/18 border-l-2 border-l-indigo-400' : ''
                }`}
              >
                <span className="text-[#8993a8] shrink-0 tabular-nums">
                  {formatTerminalClock(c.timestamp)}
                </span>
                <span className="font-semibold text-indigo-300 shrink-0">
                  {c.username}:
                </span>
                <span className="text-[#e6e9ef] break-all">{c.content}</span>
              </div>
            );
          })}
        </div>
      </Modal>
    </div>
  );
}
