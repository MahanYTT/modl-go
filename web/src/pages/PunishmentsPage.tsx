import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Clock,
  Download,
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
import {
  GlassCheckbox,
  GlassSelect,
  SegmentedControl,
} from '../components/ui/Controls';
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

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkMode, setBulkMode] = useState<'pardon' | 'duration' | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  const [modalState, setModalState] = useState<{
    item: LedgerPunishmentItem;
    mode: 'view' | 'pardon' | 'duration';
  } | null>(null);
  const [modReason, setModReason] = useState('');
  const [durVal, setDurVal] = useState(24);
  const [durUnit, setDurUnit] = useState<'minutes' | 'hours' | 'days'>('hours');
  const [submitting, setSubmitting] = useState(false);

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
        title: 'Could not load sanctions ledger',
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
      toast({ title: 'No sanctions to export', tone: 'error' });
      return;
    }
    const escapeCsv = (val: unknown) => {
      const str = String(val ?? '');
      if (/[",\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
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
    a.download = `orbitalsmp-sanctions-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast({
      title: `Exported ${source.length} sanction(s) to CSV`,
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
                ? 'Bulk revoked via Sanctions Ledger'
                : 'Bulk duration update via Sanctions Ledger'),
            issuerName: user?.minecraftUsername || user?.username || user?.email,
            issuerId: user?.id,
            items: selectedItems.map((it) => ({
              playerUuid: it.playerUuid,
              punishmentId: it.id,
            })),
          },
        },
      );
      const changed = res.updated ?? 0;
      toast({
        title: (bulkMode === 'pardon' ? 'Revoked ' : 'Changed duration on ') + changed + ' of ' + selectedItems.length + ' sanctions',
        tone: changed === selectedItems.length ? 'success' : 'error',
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
              reason: modReason.trim() || 'Revoked via Sanctions Ledger',
              issuerName: user?.minecraftUsername || user?.username || user?.email,
              issuerId: user?.id,
            },
          },
        );
        toast({ title: `Revoked sanction #${item.id}` });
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
              reason: modReason.trim() || 'Modified duration via Sanctions Ledger',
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
    <div className="space-y-3 animate-panel-in">
      {/* SINGLE-ROW SANCTIONS TOOLBAR */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <SegmentedControl
          value={statusFilter}
          onChange={(v) => {
            setStatusFilter(v);
            setPage(1);
          }}
          items={[
            { value: 'all', label: 'All', count: summary.total ?? 0 },
            {
              value: 'active',
              label: 'Active',
              count: summary.active ?? 0,
              dotColor: 'bg-red-400',
            },
            { value: 'expired', label: 'Expired', count: summary.expired ?? 0 },
            { value: 'pardoned', label: 'Revoked', count: summary.pardoned ?? 0 },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8993a8]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search #ID, player, reason, issuer…"
              className="h-8 w-48 sm:w-60 rounded-lg glass-input pl-8 pr-3 text-xs"
            />
          </div>

          <GlassSelect
            size="sm"
            value={enfFilter}
            onChange={(v) => {
              setEnfFilter(v);
              setPage(1);
            }}
            menuMinWidth={168}
            options={[
              {
                value: 'all',
                label: 'All Sanctions',
                badge: String(summary.total ?? 0),
              },
              { value: 'ban', label: 'Bans', badge: String(summary.bans ?? 0) },
              { value: 'mute', label: 'Mutes', badge: String(summary.mutes ?? 0) },
              {
                value: 'blacklist',
                label: 'Blacklists',
                badge: String(summary.blacklists ?? 0),
              },
              { value: 'kick', label: 'Kicks', badge: String(summary.kicks ?? 0) },
            ]}
          />

          <GlassSelect
            size="sm"
            value={catFilter}
            onChange={(v) => {
              setCatFilter(v);
              setPage(1);
            }}
            menuMinWidth={154}
            options={[
              { value: 'all', label: 'All Categories' },
              { value: 'Social', label: 'Social' },
              { value: 'Gameplay', label: 'Gameplay' },
              { value: 'Administrative', label: 'Administrative' },
            ]}
          />

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg glass-control px-2.5 text-xs text-[#c8ceda] hover:text-white cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>
              {selectedItems.length > 0 ? `CSV (${selectedItems.length})` : 'CSV'}
            </span>
          </button>

          <button
            type="button"
            onClick={loadLedger}
            title="Refresh ledger"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg glass-control text-[#98a0b3] hover:text-white cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* SANCTIONS LEDGER TABLE */}
      <GlassPanel className="overflow-hidden">
        {/* Docked Bulk Bar (centered cleanly inside the ledger pane when rows are checked) */}
        {selectedItems.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-400/25 bg-indigo-500/[0.08] px-5 py-2.5 text-xs">
            <span className="font-medium text-white">
              <strong className="font-mono text-indigo-300">
                {selectedItems.length}
              </strong>{' '}
              sanction(s) selected
            </span>
            <div className="flex items-center gap-2">
              <PillButton
                variant="success"
                size="xs"
                icon={<RotateCcw className="h-3 w-3" />}
                onClick={() => {
                  setModReason('');
                  setBulkMode('pardon');
                }}
              >
                Bulk Revoke
              </PillButton>
              <PillButton
                variant="ghost"
                size="xs"
                icon={<Clock className="h-3 w-3" />}
                onClick={() => {
                  setModReason('');
                  setBulkMode('duration');
                }}
              >
                Set Duration
              </PillButton>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="rounded-md p-1 text-[#98a0b3] hover:text-white cursor-pointer"
                title="Clear selection"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="py-16 text-center text-xs text-[#8993a8]">
            Loading sanctions ledger…
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Gavel className="h-5 w-5" />}
            title="No sanctions match current filters"
            description="Issued bans, mutes, kicks, warnings, and blacklists appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.065] text-[11px] font-medium uppercase tracking-[0.05em] text-[#8993a8]">
                  <th className="py-2.5 pl-5 pr-2 w-9">
                    <GlassCheckbox
                      checked={items.length > 0 && selectedIds.size === items.length}
                      indeterminate={
                        selectedIds.size > 0 && selectedIds.size < items.length
                      }
                      onChange={toggleSelectAllOnPage}
                      ariaLabel="Select all sanctions on page"
                    />
                  </th>
                  <th className="py-2.5 px-3">Sanction</th>
                  <th className="py-2.5 px-3">Player</th>
                  <th className="py-2.5 px-3">Status & Duration</th>
                  <th className="py-2.5 px-3 hidden lg:table-cell">Reason</th>
                  <th className="py-2.5 px-3 hidden md:table-cell">Issued By</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.045] text-xs">
                {items.map((p) => {
                  const isActive =
                    p.lifecycleStatus === 'active' ||
                    p.lifecycleStatus === 'unstarted';
                  const checked = selectedIds.has(p.id);
                  return (
                    <tr
                      key={p.id}
                      onClick={() => setModalState({ item: p, mode: 'view' })}
                      className={`transition-colors cursor-pointer ${
                        checked ? 'bg-indigo-500/[0.07]' : 'hover:bg-white/[0.028]'
                      }`}
                    >
                      <td
                        className="py-2.5 pl-5 pr-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <GlassCheckbox
                          checked={checked}
                          onChange={() => toggleSelectOne(p.id)}
                          ariaLabel={`Select sanction #${p.id}`}
                        />
                      </td>

                      {/* Non-wrapping Sanction + ID */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <div className="flex items-center gap-2">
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
                          <span className="text-[13px] font-medium text-[#f4f5f7]">
                            {p.typeName}
                          </span>
                          {p.aiGenerated && (
                            <span title="Issued via AI Triage">
                              <Sparkles className="h-3 w-3 text-indigo-400" />
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-[#8993a8]">
                          #{p.id}
                        </div>
                      </td>

                      <td
                        className="py-2.5 px-3 whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openInspector(p.playerUuid, 'history')}
                          className="flex items-center gap-2.5 text-left hover:opacity-90 cursor-pointer"
                        >
                          <McAvatar
                            uuid={p.playerUuid}
                            username={p.playerUsername}
                            size={28}
                          />
                          <div>
                            <div className="text-[13px] font-medium text-[#f4f5f7]">
                              {p.playerUsername}
                            </div>
                            <div className="font-mono text-[10.5px] text-[#8993a8]">
                              {shortUuid(p.playerUuid)}
                            </div>
                          </div>
                        </button>
                      </td>

                      {/* Single crisp Status + Countdown (no duplicated "Permanent" text!) */}
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        {p.lifecycleStatus === 'pardoned' ? (
                          <div className="flex items-center gap-2">
                            <StatusPill tone="neutral">Revoked</StatusPill>
                            {p.pardonedBy && (
                              <span className="font-mono text-[10.5px] text-[#8993a8]">
                                by {p.pardonedBy}
                              </span>
                            )}
                          </div>
                        ) : isActive ? (
                          <div className="flex items-center gap-2">
                            <StatusPill tone="crimson" dot pulse>
                              Active
                            </StatusPill>
                            <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                              {p.permanent || !p.expiresAt
                                ? 'Permanent'
                                : formatCountdown(p.expiresAt, nowMs)}
                            </span>
                          </div>
                        ) : p.lifecycleStatus === 'instant' ? (
                          <StatusPill tone="blue">Instant Kick</StatusPill>
                        ) : (
                          <div className="flex items-center gap-2">
                            <StatusPill tone="emerald">Expired</StatusPill>
                            <span className="font-mono text-[10.5px] text-[#8993a8]">
                              {p.durationFormatted}
                            </span>
                          </div>
                        )}
                      </td>

                      <td className="py-2.5 px-3 hidden lg:table-cell max-w-xs">
                        <p className="truncate text-[#c8ceda]">{p.reason}</p>
                        {p.evidence.length > 0 && (
                          <span className="font-mono text-[10px] text-indigo-300">
                            {p.evidence.length} proof item(s)
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 px-3 hidden md:table-cell whitespace-nowrap font-mono text-[11px] text-[#98a0b3]">
                        <div>{p.issuerName}</div>
                        <div className="text-[10px] text-[#8993a8]">
                          {formatTimestamp(p.issuedAt)}
                        </div>
                      </td>

                      <td
                        className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isActive ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setModReason('');
                                setModalState({ item: p, mode: 'duration' });
                              }}
                              className="rounded-lg glass-control px-2 py-1 text-[11px] text-[#c8ceda] hover:text-white cursor-pointer"
                            >
                              Duration
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setModReason('');
                                setModalState({ item: p, mode: 'pardon' });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/22 bg-emerald-500/[0.08] px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/20 cursor-pointer"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>Revoke</span>
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#8993a8]">Inspect →</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {total > 50 && (
          <div className="flex items-center justify-between border-t border-white/[0.065] px-5 py-2.5 text-xs text-[#8993a8]">
            <span className="font-mono">
              {(page - 1) * 50 + 1}–{Math.min(page * 50, total)} of {total}
            </span>
            <div className="flex items-center gap-1.5">
              <PillButton
                variant="ghost"
                size="xs"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Prev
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

      {/* Bulk Revoke / Bulk Duration Modal */}
      <Modal
        open={Boolean(bulkMode)}
        onClose={() => setBulkMode(null)}
        title={
          bulkMode === 'pardon'
            ? `Bulk Revoke ${selectedItems.length} Sanction(s)`
            : `Bulk Update Duration (${selectedItems.length} Selected)`
        }
        subtitle="Syncs immediately to connected Minecraft servers over WebSockets."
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
                <label className="block text-xs text-[#98a0b3] mb-1">
                  Effective Duration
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
                <label className="block text-xs text-[#98a0b3] mb-1">Unit</label>
                <GlassSelect
                  value={durUnit}
                  onChange={(v) => setDurUnit(v as any)}
                  className="w-full"
                  options={[
                    { value: 'minutes', label: 'minutes' },
                    { value: 'hours', label: 'hours' },
                    { value: 'days', label: 'days' },
                  ]}
                />
              </div>
            </div>
          )}
          <div>
            <label className="block text-xs text-[#98a0b3] mb-1">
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
            ? `Revoke Sanction #${modalState.item.id}`
            : modalState?.mode === 'duration'
              ? `Modify Duration · #${modalState.item.id}`
              : `Sanction #${modalState?.item.id} · ${modalState?.item.typeName}`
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
                Open Player Profile
              </PillButton>
              <PillButton
                variant="primary"
                size="sm"
                onClick={() => setModalState(null)}
              >
                Done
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
          <div className="space-y-3.5 text-xs">
            <div className="grid grid-cols-2 hairline-matrix rounded-xl overflow-hidden border border-white/[0.07]">
              <div className="hairline-cell p-3">
                <div className="text-[#8993a8]">Issued By</div>
                <div className="mt-0.5 font-semibold text-white">
                  {modalState.item.issuerName}
                </div>
                <div className="font-mono text-[10.5px] text-[#8993a8]">
                  {formatTimestamp(modalState.item.issuedAt)}
                </div>
              </div>
              <div className="hairline-cell p-3">
                <div className="text-[#8993a8]">Duration & Points</div>
                <div className="mt-0.5 font-mono font-semibold text-white">
                  {modalState.item.durationFormatted} · {modalState.item.points} pts
                </div>
                <div className="text-[10.5px] text-[#8993a8] capitalize">
                  Severity: {modalState.item.severity || 'regular'}
                </div>
              </div>
            </div>

            <div className="rounded-xl glass-well p-3">
              <div className="text-[#8993a8] mb-1">Reason</div>
              <div className="text-white">{modalState.item.reason}</div>
            </div>

            {modalState.item.evidence.length > 0 && (
              <div className="rounded-xl glass-well p-3 space-y-2">
                <div className="font-semibold text-white">
                  Attached Proof ({modalState.item.evidence.length})
                </div>
                <EvidenceGallery items={modalState.item.evidence} />
              </div>
            )}

            {modalState.item.modifications.length > 0 && (
              <div className="rounded-xl glass-well p-3 space-y-1.5">
                <div className="font-semibold text-white">Audit Trail</div>
                {modalState.item.modifications.map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center justify-between font-mono text-[11px] text-[#98a0b3]"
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
                  <label className="block text-xs text-[#98a0b3] mb-1">
                    Effective Duration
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
                  <label className="block text-xs text-[#98a0b3] mb-1">Unit</label>
                  <GlassSelect
                    value={durUnit}
                    onChange={(v) => setDurUnit(v as any)}
                    className="w-full"
                    options={[
                      { value: 'minutes', label: 'minutes' },
                      { value: 'hours', label: 'hours' },
                      { value: 'days', label: 'days' },
                    ]}
                  />
                </div>
              </div>
            )}
            <div>
              <label className="block text-xs text-[#98a0b3] mb-1">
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
