import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckSquare,
  Clock,
  Download,
  Eye,
  Gavel,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import {
  formatCountdown,
  formatTimestamp,
  shortUuid,
} from '../lib/format';
import type { LedgerPunishmentItem } from '../lib/types';
import { EvidenceGallery } from '../components/ui/EvidenceUploader';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  Modal,
  StatusPill,
} from '../components/ui/Primitives';

export function PunishmentsPage() {
  const { user, openInspector, realtimeTick, refreshLiveKpis, toast } =
    useWorkstation();
  const [searchParams] = useSearchParams();

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [statusFilter, setStatusFilter] = useState(
    searchParams.get('status') || 'all',
  );
  const [enfFilter, setEnfFilter] = useState('all');
  const [catFilter, setCatFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<LedgerPunishmentItem[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState(Date.now());

  // Multi-select bulk operations state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<'pardon' | 'duration' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Single Detail / Revoke / Modify modal
  const [modalState, setModalState] = useState<{
    item: LedgerPunishmentItem;
    mode: 'view' | 'pardon' | 'duration';
  } | null>(null);
  const [modReason, setModReason] = useState('');
  const [durVal, setDurVal] = useState(24);
  const [durUnit, setDurUnit] = useState<'minutes' | 'hours' | 'days'>('hours');
  const [submitting, setSubmitting] = useState(false);

  // Live 1-second ticker for active countdown timers
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (statusFilter !== 'all') qs.set('status', statusFilter);
      if (enfFilter !== 'all') qs.set('enforcement', enfFilter);
      if (catFilter !== 'all') qs.set('category', catFilter);
      qs.set('page', String(page));
      qs.set('limit', '50');

      const res = await apiFetch<{
        items: LedgerPunishmentItem[];
        total: number;
        summary: Record<string, number>;
      }>(`/v1/panel/punishments/ledger?${qs.toString()}`);

      const nextItems = Array.isArray(res?.items) ? res.items : [];
      setItems(nextItems);
      setTotal(Number(res?.total || 0));
      setSummary(res?.summary || {});
      setSelectedIds((prev) => {
        if (prev.size === 0) return prev;
        const keep = new Set<string>();
        for (const it of nextItems) {
          if (prev.has(it.id)) keep.add(it.id);
        }
        return keep;
      });
    } catch (err: any) {
      toast({
        title: 'Could not load punishments ledger',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [search, statusFilter, enfFilter, catFilter, page, toast]);

  useEffect(() => {
    const t = window.setTimeout(() => loadLedger(), 90);
    return () => window.clearTimeout(t);
  }, [loadLedger, realtimeTick]);

  const selectedItems = useMemo(
    () => items.filter((it) => selectedIds.has(it.id)),
    [items, selectedIds],
  );

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllOnPage = () => {
    if (items.length === 0) return;
    if (selectedIds.size === items.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((it) => it.id)));
    }
  };

  const handleExportCsv = () => {
    const source = selectedItems.length > 0 ? selectedItems : items;
    if (source.length === 0) {
      toast({ title: 'No punishments to export', tone: 'error' });
      return;
    }
    const escapeCsv = (val: unknown) => {
      const str = String(val ?? '');
      if (/[",\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
      }
      return str;
    };
    const headers = [
      'PunishmentID',
      'Type',
      'Category',
      'Enforcement',
      'PlayerUsername',
      'PlayerUUID',
      'Status',
      'Duration',
      'Severity',
      'Points',
      'Reason',
      'IssuedBy',
      'IssuedAtISO',
      'ExpiresAtISO',
      'PardonedBy',
    ];
    const rows = source.map((p) => [
      p.id,
      p.typeName,
      p.category,
      p.enforcementCategory,
      p.playerUsername,
      p.playerUuid,
      p.lifecycleStatus,
      p.durationFormatted,
      p.severity || 'regular',
      p.points,
      p.reason,
      p.issuerName,
      p.issuedAt ? new Date(Number(p.issuedAt)).toISOString() : '',
      p.expiresAt ? new Date(Number(p.expiresAt)).toISOString() : '',
      p.pardonedBy || '',
    ]);
    const csv = [
      headers.join(','),
      ...rows.map((r) => r.map(escapeCsv).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `orbitalsmp-punishments-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: `Exported ${source.length} punishment(s) to CSV`,
      tone: 'success',
    });
  };

  const handleBulkSubmit = async () => {
    if (!bulkMode || selectedItems.length === 0) return;
    setBulkBusy(true);
    try {
      const mult =
        durUnit === 'minutes'
          ? 60_000
          : durUnit === 'hours'
            ? 3_600_000
            : 86_400_000;
      const durationMs = Math.max(1, Number(durVal || 1)) * mult;

      const res = await apiFetch<{ updated?: number }>(
        '/v1/panel/punishments/ledger/bulk',
        {
          method: 'POST',
          body: {
            action: bulkMode,
            durationMs: bulkMode === 'duration' ? durationMs : undefined,
            reason:
              modReason.trim() ||
              (bulkMode === 'pardon'
                ? 'Bulk revoked via Punishments Ledger'
                : 'Bulk duration update via Punishments Ledger'),
            issuerName: user?.minecraftUsername || user?.username || user?.email,
            issuerId: user?.id,
            items: selectedItems.map((it) => ({
              playerUuid: it.playerUuid,
              punishmentId: it.id,
            })),
          },
        },
      );
      toast({
        title:
          bulkMode === 'pardon'
            ? `Bulk revoked ${res?.updated ?? selectedItems.length} punishment(s)`
            : `Updated duration on ${res?.updated ?? selectedItems.length} punishment(s)`,
        tone: 'success',
      });
      setBulkMode(null);
      setModReason('');
      setSelectedIds(new Set());
      await loadLedger();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({ title: 'Bulk action failed', description: err?.message, tone: 'error' });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleApplyModification = async () => {
    if (!modalState) return;
    setSubmitting(true);
    try {
      const { item, mode } = modalState;
      if (mode === 'pardon') {
        await apiFetch(
          `/v1/panel/players/${item.playerUuid}/punishments/${item.id}/modifications`,
          {
            method: 'POST',
            body: {
              type: 'MANUAL_PARDON',
              reason: modReason.trim() || 'Revoked via Punishments Ledger',
              issuerName: user?.minecraftUsername || user?.username || user?.email,
              issuerId: user?.id,
            },
          },
        );
        toast({ title: `Revoked punishment #${item.id}` });
      } else if (mode === 'duration') {
        const mult =
          durUnit === 'minutes'
            ? 60_000
            : durUnit === 'hours'
              ? 3_600_000
              : 86_400_000;
        const effectiveMs = Math.max(1, Number(durVal || 1)) * mult;
        await apiFetch(
          `/v1/panel/players/${item.playerUuid}/punishments/${item.id}/modifications`,
          {
            method: 'POST',
            body: {
              type: 'MANUAL_DURATION_CHANGE',
              effectiveDuration: String(effectiveMs),
              reason: modReason.trim() || 'Modified duration via Punishments Ledger',
              issuerName: user?.minecraftUsername || user?.username || user?.email,
              issuerId: user?.id,
            },
          },
        );
        toast({ title: `Updated duration on #${item.id}` });
      }
      setModalState(null);
      setModReason('');
      await loadLedger();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({ title: 'Action failed', description: err?.message, tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4 animate-panel-in pb-16">
      {/* Filter & Summary Bar */}
      <GlassPanel className="p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6c7486]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search punishment #ID, player, UUID, reason, or staff issuer…"
              className="w-full rounded-full glass-input pl-10 pr-4 py-2 text-xs sm:text-sm"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={enfFilter}
              onChange={(e) => {
                setEnfFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-full glass-input px-3.5 py-2 text-xs bg-[#12161f]"
            >
              <option value="all">All Sanctions ({summary.total ?? 0})</option>
              <option value="ban">Bans ({summary.bans ?? 0})</option>
              <option value="mute">Mutes ({summary.mutes ?? 0})</option>
              <option value="blacklist">Blacklists ({summary.blacklists ?? 0})</option>
              <option value="kick">Kicks ({summary.kicks ?? 0})</option>
            </select>

            <select
              value={catFilter}
              onChange={(e) => {
                setCatFilter(e.target.value);
                setPage(1);
              }}
              className="rounded-full glass-input px-3.5 py-2 text-xs bg-[#12161f]"
            >
              <option value="all">All Categories</option>
              <option value="Administrative">Administrative</option>
              <option value="Social">Social</option>
              <option value="Gameplay">Gameplay</option>
            </select>

            <PillButton
              variant="ghost"
              size="sm"
              onClick={handleExportCsv}
              icon={<Download className="h-3.5 w-3.5" />}
            >
              {selectedItems.length > 0
                ? `Export CSV (${selectedItems.length})`
                : 'Export CSV'}
            </PillButton>

            <PillButton
              variant="ghost"
              size="sm"
              onClick={loadLedger}
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
            >
              Refresh
            </PillButton>
          </div>
        </div>

        {/* Status Filter Pills */}
        <div className="flex items-center gap-1.5 overflow-x-auto">
          {[
            { id: 'all', label: `All (${summary.total ?? 0})` },
            { id: 'active', label: `Active (${summary.active ?? 0})` },
            { id: 'expired', label: `Expired (${summary.expired ?? 0})` },
            { id: 'pardoned', label: `Revoked / Pardoned (${summary.pardoned ?? 0})` },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setStatusFilter(tab.id);
                setPage(1);
              }}
              className={`rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/40'
                  : 'bg-white/[0.03] text-[#a1a8b8] border border-white/[0.07] hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </GlassPanel>

      {/* Punishments Ledger Table */}
      <GlassPanel className="overflow-hidden">
        {loading && items.length === 0 ? (
          <div className="py-16 text-center text-xs text-[#6c7486]">
            Loading sanctions ledger…
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Gavel className="h-5 w-5" />}
            title="No punishments match current filters"
            description="Issued bans, mutes, kicks, warnings, and blacklists appear in this ledger."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.07] text-[11px] font-semibold uppercase tracking-wider text-[#6c7486]">
                  <th className="py-3 pl-5 pr-2 w-10">
                    <input
                      type="checkbox"
                      checked={items.length > 0 && selectedIds.size === items.length}
                      onChange={toggleSelectAllOnPage}
                      aria-label="Select all punishments on page"
                      className="rounded accent-indigo-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-3">ID & Sanction</th>
                  <th className="py-3 px-3">Player</th>
                  <th className="py-3 px-3">Status & Countdown</th>
                  <th className="py-3 px-3 hidden lg:table-cell">Reason</th>
                  <th className="py-3 px-3 hidden md:table-cell">Issued By</th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {items.map((p) => {
                  const isActive =
                    p.lifecycleStatus === 'active' || p.lifecycleStatus === 'unstarted';
                  const checked = selectedIds.has(p.id);
                  return (
                    <tr
                      key={p.id}
                      className={`transition-colors ${
                        checked ? 'bg-indigo-500/[0.08]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="py-3 pl-5 pr-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSelectOne(p.id)}
                          aria-label={`Select punishment #${p.id}`}
                          className="rounded accent-indigo-500 cursor-pointer"
                        />
                      </td>

                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white">
                            {p.typeName}
                          </span>
                          <StatusPill
                            tone={
                              p.enforcementCategory === 'BAN' ||
                              p.enforcementCategory === 'BLACKLIST'
                                ? 'crimson'
                                : p.enforcementCategory === 'MUTE'
                                  ? 'amber'
                                  : 'neutral'
                            }
                          >
                            {p.enforcementCategory || p.category}
                          </StatusPill>
                          {p.aiGenerated && (
                            <span title="Issued via AI Triage">
                              <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[#6c7486]">
                          #{p.id} · {p.durationFormatted}
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <button
                          type="button"
                          onClick={() => openInspector(p.playerUuid, 'history')}
                          className="flex items-center gap-2.5 text-left hover:opacity-90 cursor-pointer"
                        >
                          <McAvatar
                            uuid={p.playerUuid}
                            username={p.playerUsername}
                            size={30}
                          />
                          <div>
                            <div className="font-semibold text-white">
                              {p.playerUsername}
                            </div>
                            <div className="font-mono text-[10px] text-[#6c7486]">
                              {shortUuid(p.playerUuid)}
                            </div>
                          </div>
                        </button>
                      </td>

                      <td className="py-3 px-3">
                        {p.lifecycleStatus === 'pardoned' ? (
                          <div>
                            <StatusPill tone="neutral">Revoked</StatusPill>
                            {p.pardonedBy && (
                              <div className="mt-0.5 font-mono text-[10px] text-[#6c7486]">
                                by {p.pardonedBy}
                              </div>
                            )}
                          </div>
                        ) : isActive ? (
                          <div>
                            <StatusPill tone="crimson" dot pulse>
                              Active
                            </StatusPill>
                            <div className="mt-0.5 font-mono text-[11px] text-amber-300 tabular-nums">
                              {p.permanent || !p.expiresAt
                                ? 'Permanent'
                                : formatCountdown(p.expiresAt, nowMs)}
                            </div>
                          </div>
                        ) : p.lifecycleStatus === 'instant' ? (
                          <StatusPill tone="blue">Instant Kick</StatusPill>
                        ) : (
                          <StatusPill tone="emerald">Expired</StatusPill>
                        )}
                      </td>

                      <td className="py-3 px-3 hidden lg:table-cell max-w-xs">
                        <p className="truncate text-[#d6dbe6]">{p.reason}</p>
                        {p.evidence.length > 0 && (
                          <span className="font-mono text-[10px] text-indigo-300">
                            {p.evidence.length} proof item(s)
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-3 hidden md:table-cell font-mono text-[11px] text-[#a1a8b8]">
                        <div>{p.issuerName}</div>
                        <div className="text-[10px] text-[#6c7486]">
                          {formatTimestamp(p.issuedAt)}
                        </div>
                      </td>

                      <td className="py-3 pl-3 pr-5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <PillButton
                            variant="ghost"
                            size="xs"
                            icon={<Eye className="h-3 w-3" />}
                            onClick={() => setModalState({ item: p, mode: 'view' })}
                          >
                            Details
                          </PillButton>
                          {isActive && (
                            <>
                              <PillButton
                                variant="ghost"
                                size="xs"
                                icon={<Clock className="h-3 w-3" />}
                                onClick={() => {
                                  setModReason('');
                                  setModalState({ item: p, mode: 'duration' });
                                }}
                              >
                                Modify
                              </PillButton>
                              <PillButton
                                variant="success"
                                size="xs"
                                icon={<RotateCcw className="h-3 w-3" />}
                                onClick={() => {
                                  setModReason('');
                                  setModalState({ item: p, mode: 'pardon' });
                                }}
                              >
                                Revoke
                              </PillButton>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > 50 && (
          <div className="flex items-center justify-between border-t border-white/[0.07] px-5 py-3 text-xs text-[#6c7486]">
            <span className="font-mono">
              Showing {(page - 1) * 50 + 1}–{Math.min(page * 50, total)} of {total}
            </span>
            <div className="flex items-center gap-2">
              <PillButton
                variant="ghost"
                size="xs"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </PillButton>
              <PillButton
                variant="ghost"
                size="xs"
                disabled={page * 50 >= total}
                onClick={() => setPage((p) => p + 1)}
              >
                Next
              </PillButton>
            </div>
          </div>
        )}
      </GlassPanel>

      {/* Floating Liner-style Glass Bulk Action Bar */}
      {selectedItems.length > 0 && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-40 glass-surface-elevated rounded-full border border-indigo-400/35 px-4 py-2.5 shadow-2xl flex flex-wrap items-center gap-2.5 animate-panel-in">
          <div className="flex items-center gap-1.5 text-xs font-medium text-white pr-1">
            <CheckSquare className="h-3.5 w-3.5 text-indigo-400" />
            <span className="font-mono font-bold text-indigo-300">
              {selectedItems.length}
            </span>
            <span>selected</span>
          </div>

          <PillButton
            variant="success"
            size="xs"
            icon={<RotateCcw className="h-3 w-3" />}
            onClick={() => {
              setModReason('');
              setBulkMode('pardon');
            }}
          >
            Bulk Revoke / Pardon
          </PillButton>

          <PillButton
            variant="indigo"
            size="xs"
            icon={<Clock className="h-3 w-3" />}
            onClick={() => {
              setModReason('');
              setBulkMode('duration');
            }}
          >
            Bulk Set Duration
          </PillButton>

          <PillButton
            variant="ghost"
            size="xs"
            icon={<Download className="h-3 w-3" />}
            onClick={handleExportCsv}
          >
            Export CSV
          </PillButton>

          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="rounded-full p-1 text-[#a1a8b8] hover:bg-white/[0.08] hover:text-white cursor-pointer"
            title="Clear selection"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Bulk Revoke / Bulk Duration Modal */}
      <Modal
        open={Boolean(bulkMode)}
        onClose={() => setBulkMode(null)}
        title={
          bulkMode === 'pardon'
            ? `Bulk Revoke ${selectedItems.length} Punishment(s)`
            : `Bulk Update Duration (${selectedItems.length} Selected)`
        }
        subtitle="Changes sync immediately to connected Purpur / Velocity servers over realtime WebSockets."
        footer={
          <>
            <PillButton variant="ghost" size="sm" onClick={() => setBulkMode(null)}>
              Cancel
            </PillButton>
            <PillButton
              variant={bulkMode === 'pardon' ? 'success' : 'primary'}
              size="sm"
              loading={bulkBusy}
              onClick={handleBulkSubmit}
            >
              {bulkMode === 'pardon' ? 'Confirm Bulk Revoke' : 'Apply Duration'}
            </PillButton>
          </>
        }
      >
        <div className="space-y-3">
          {bulkMode === 'duration' && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">
                  New Effective Duration
                </label>
                <input
                  type="number"
                  min={1}
                  value={durVal}
                  onChange={(e) => setDurVal(Number(e.target.value))}
                  className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">Unit</label>
                <select
                  value={durUnit}
                  onChange={(e) => setDurUnit(e.target.value as any)}
                  className="w-full rounded-xl glass-input px-3 py-2 text-xs bg-[#12161f]"
                >
                  <option value="minutes">minutes</option>
                  <option value="hours">hours</option>
                  <option value="days">days</option>
                </select>
              </div>
            </div>
          )}
          <div>
            <label className="block text-xs text-[#a1a8b8] mb-1">
              Audit Trail Reason
            </label>
            <textarea
              rows={3}
              value={modReason}
              onChange={(e) => setModReason(e.target.value)}
              placeholder="Reason recorded across all selected sanctions…"
              className="w-full rounded-xl glass-input px-3 py-2 text-xs"
            />
          </div>
        </div>
      </Modal>

      {/* Single Evidence Preview / Revoke / Duration Modal */}
      <Modal
        open={Boolean(modalState)}
        onClose={() => setModalState(null)}
        title={
          modalState?.mode === 'pardon'
            ? `Revoke Punishment #${modalState.item.id}`
            : modalState?.mode === 'duration'
              ? `Modify Duration · #${modalState.item.id}`
              : `Punishment #${modalState?.item.id} · ${modalState?.item.typeName}`
        }
        subtitle={
          modalState
            ? `${modalState.item.playerUsername} (${modalState.item.playerUuid})`
            : undefined
        }
        footer={
          modalState?.mode === 'view' ? (
            <>
              <PillButton
                variant="ghost"
                size="sm"
                onClick={() => {
                  const u = modalState.item.playerUuid;
                  setModalState(null);
                  openInspector(u, 'history');
                }}
              >
                Open Player Inspector
              </PillButton>
              <PillButton
                variant="primary"
                size="sm"
                onClick={() => setModalState(null)}
              >
                Close
              </PillButton>
            </>
          ) : (
            <>
              <PillButton variant="ghost" size="sm" onClick={() => setModalState(null)}>
                Cancel
              </PillButton>
              <PillButton
                variant={modalState?.mode === 'pardon' ? 'success' : 'primary'}
                size="sm"
                loading={submitting}
                onClick={handleApplyModification}
              >
                {modalState?.mode === 'pardon' ? 'Confirm Revocation' : 'Update Duration'}
              </PillButton>
            </>
          )
        }
      >
        {modalState?.mode === 'view' ? (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-white/[0.03] p-3">
                <div className="text-[#6c7486]">Issued By</div>
                <div className="mt-0.5 font-semibold text-white">
                  {modalState.item.issuerName}
                </div>
                <div className="font-mono text-[11px] text-[#6c7486]">
                  {formatTimestamp(modalState.item.issuedAt)}
                </div>
              </div>
              <div className="rounded-xl bg-white/[0.03] p-3">
                <div className="text-[#6c7486]">Duration & Points</div>
                <div className="mt-0.5 font-mono font-semibold text-white">
                  {modalState.item.durationFormatted} · {modalState.item.points} pts
                </div>
                <div className="text-[11px] text-[#6c7486] capitalize">
                  Severity: {modalState.item.severity || 'regular'}
                </div>
              </div>
            </div>

            <div className="rounded-xl bg-white/[0.03] p-3">
              <div className="text-[#6c7486] mb-1">Reason</div>
              <div className="text-white">{modalState.item.reason}</div>
            </div>

            {modalState.item.evidence.length > 0 && (
              <div className="rounded-xl bg-white/[0.03] p-3 space-y-2">
                <div className="font-semibold text-white">
                  Evidence & Proof ({modalState.item.evidence.length})
                </div>
                <EvidenceGallery items={modalState.item.evidence} />
              </div>
            )}

            {modalState.item.modifications.length > 0 && (
              <div className="rounded-xl bg-white/[0.03] p-3 space-y-1.5">
                <div className="font-semibold text-white">Modification Audit Trail</div>
                {modalState.item.modifications.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between font-mono text-[11px] text-[#a1a8b8]"
                  >
                    <span>
                      {m.type} · {m.reason}
                    </span>
                    <span>{formatTimestamp(m.date)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {modalState?.mode === 'duration' && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#a1a8b8] mb-1">
                    New Effective Duration
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={durVal}
                    onChange={(e) => setDurVal(Number(e.target.value))}
                    className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#a1a8b8] mb-1">Unit</label>
                  <select
                    value={durUnit}
                    onChange={(e) => setDurUnit(e.target.value as any)}
                    className="w-full rounded-xl glass-input px-3 py-2 text-xs bg-[#12161f]"
                  >
                    <option value="minutes">minutes</option>
                    <option value="hours">hours</option>
                    <option value="days">days</option>
                  </select>
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs text-[#a1a8b8] mb-1">
                Audit Reason
              </label>
              <textarea
                rows={3}
                value={modReason}
                onChange={(e) => setModReason(e.target.value)}
                placeholder="Reason logged in moderation audit trail…"
                className="w-full rounded-xl glass-input px-3 py-2 text-xs"
              />
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
