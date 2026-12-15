import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  ChevronRight,
  Gavel,
  Globe,
  Link2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import {
  formatPlaytime,
  formatRelativeTime,
  isBedrockPlayer,
  shortUuid,
} from '../lib/format';
import type { DirectoryPlayerCard } from '../lib/types';
import { GlassSelect, SegmentedControl } from '../components/ui/Controls';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  Modal,
  RiskBadge,
  StatusPill,
} from '../components/ui/Primitives';

export function PlayersPage() {
  const { openInspector, realtimeTick, toast } = useWorkstation();
  const params = useParams<{ uuid?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [onlineFilter, setOnlineFilter] = useState(searchParams.get('online') || '');
  const [riskFilter, setRiskFilter] = useState(searchParams.get('risk') || '');
  const [sortBy, setSortBy] = useState(searchParams.get('sort') || '');
  const [page, setPage] = useState(1);

  const [players, setPlayers] = useState<DirectoryPlayerCard[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [newUuid, setNewUuid] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (params.uuid) {
      openInspector(params.uuid, 'overview');
    }
  }, [params.uuid, openInspector]);

  const loadPlayers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('search', search.trim());
      if (onlineFilter) qs.set('online', onlineFilter);
      if (riskFilter) qs.set('risk', riskFilter);
      if (sortBy) qs.set('sort', sortBy);
      qs.set('page', String(page));
      qs.set('limit', '50');

      const res = await apiFetch<{
        players: DirectoryPlayerCard[];
        total: number;
        summary: Record<string, number>;
      }>(`/v1/panel/players/directory?${qs.toString()}`);

      setPlayers(Array.isArray(res?.players) ? res.players : []);
      setTotal(Number(res?.total || 0));
      setSummary(res?.summary || {});
    } catch (err: any) {
      toast({
        title: 'Failed to load players directory',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setLoading(false);
    }
  }, [search, onlineFilter, riskFilter, sortBy, page, toast]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      loadPlayers();
    }, 90);
    return () => window.clearTimeout(t);
  }, [loadPlayers, realtimeTick]);

  const handleCreatePlayer = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      await apiFetch('/v1/panel/players', {
        method: 'POST',
        body: {
          minecraftUuid: newUuid.trim(),
          username: newUsername.trim(),
        },
      });
      toast({ title: `Registered player ${newUsername.trim()}` });
      setCreateOpen(false);
      setNewUuid('');
      setNewUsername('');
      loadPlayers();
    } catch (err: any) {
      toast({
        title: 'Could not register player',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setCreating(false);
    }
  };

  const activeSegment =
    onlineFilter === 'true'
      ? 'online'
      : riskFilter || 'all';

  return (
    <div className="space-y-3 animate-panel-in">
      {/* SINGLE-ROW TOOLBAR (Zero double-box header clutter) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <SegmentedControl
          value={activeSegment}
          onChange={(seg) => {
            setPage(1);
            if (seg === 'all') {
              setOnlineFilter('');
              setRiskFilter('');
              setSearchParams({});
            } else if (seg === 'online') {
              setOnlineFilter('true');
              setRiskFilter('');
            } else {
              setOnlineFilter('');
              setRiskFilter(seg);
            }
          }}
          items={[
            { value: 'all', label: 'All', count: summary.total ?? 0 },
            {
              value: 'online',
              label: 'Online',
              count: summary.online ?? 0,
              dotColor: 'bg-emerald-400',
            },
            { value: 'flagged', label: 'Flagged', count: summary.flaggedRisk ?? 0 },
            { value: 'banned', label: 'Banned', count: summary.activeBans ?? 0 },
            { value: 'muted', label: 'Muted', count: summary.activeMutes ?? 0 },
            { value: 'habitual', label: 'Habitual' },
          ]}
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#636b7d]" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search username, .Bedrock, UUID, IP…"
              className="h-8 w-52 sm:w-64 rounded-lg glass-input pl-8 pr-3 text-xs"
            />
          </div>

          <GlassSelect
            size="sm"
            value={sortBy}
            onChange={(v) => {
              setSortBy(v);
              setPage(1);
            }}
            menuMinWidth={176}
            options={[
              { value: '', label: 'Sort: Online & Recent' },
              { value: 'playtime', label: 'Sort: Playtime' },
              { value: 'risk', label: 'Sort: Risk Points' },
              { value: 'punishments', label: 'Sort: Sanctions' },
              { value: 'name', label: 'Sort: Username A–Z' },
            ]}
          />

          <button
            type="button"
            onClick={loadPlayers}
            title="Refresh directory"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg glass-control text-[#98a0b3] hover:text-white cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <PillButton
            variant="primary"
            size="sm"
            onClick={() => setCreateOpen(true)}
            icon={<UserPlus className="h-3.5 w-3.5" />}
          >
            Add Player
          </PillButton>
        </div>
      </div>

      {/* PLAYERS DIRECTORY TABLE */}
      <GlassPanel className="overflow-hidden">
        {loading && players.length === 0 ? (
          <div className="py-16 text-center text-xs text-[#636b7d]">
            Loading player records…
          </div>
        ) : players.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No matching players found"
            description="Search by partial username, Floodgate .Name prefix, UUID, or IP address."
            action={
              <PillButton
                variant="ghost"
                size="sm"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setCreateOpen(true)}
              >
                Register Offline Player
              </PillButton>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.065] text-[11px] font-medium uppercase tracking-[0.05em] text-[#636b7d]">
                  <th className="py-2.5 pl-5 pr-3">Player</th>
                  <th className="py-2.5 px-3">Server</th>
                  <th className="py-2.5 px-3">Standing</th>
                  <th className="py-2.5 px-3 hidden lg:table-cell">Telemetry</th>
                  <th className="py-2.5 px-3 hidden md:table-cell">Last Seen</th>
                  <th className="py-2.5 pl-3 pr-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.045] text-xs">
                {players.map((pl) => {
                  const bedrock = isBedrockPlayer(pl.username, pl.uuid);
                  return (
                    <tr
                      key={pl.uuid}
                      onClick={() => openInspector(pl.uuid, 'overview')}
                      className="group hover:bg-white/[0.028] transition-colors cursor-pointer"
                    >
                      <td className="py-2.5 pl-5 pr-3">
                        <div className="flex items-center gap-3">
                          <McAvatar
                            uuid={pl.uuid}
                            username={pl.username}
                            size={32}
                            online={pl.online}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[13px] font-medium text-[#f4f5f7]">
                                {pl.username}
                              </span>
                              {bedrock && (
                                <span className="rounded bg-white/[0.06] px-1 py-0.2 font-mono text-[9.5px] text-[#98a0b3]">
                                  BE
                                </span>
                              )}
                              {pl.activeBan && (
                                <StatusPill tone="crimson">Banned</StatusPill>
                              )}
                              {pl.activeMute && (
                                <StatusPill tone="amber">Muted</StatusPill>
                              )}
                            </div>
                            <div className="font-mono text-[10.5px] text-[#636b7d]">
                              {shortUuid(pl.uuid)}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Clean Server Column — single dot + server name, no redundant green pill */}
                      <td className="py-2.5 px-3 font-mono text-[11.5px]">
                        {pl.online ? (
                          <span className="inline-flex items-center gap-1.5 text-[#e6e9ef]">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            <span>{pl.lastServer || 'survival'}</span>
                          </span>
                        ) : (
                          <span className="text-[#636b7d]">
                            {pl.lastServer ? `Offline · ${pl.lastServer}` : 'Offline'}
                          </span>
                        )}
                      </td>

                      {/* Quiet Achromatic Clean vs Highlighted Offenders */}
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <RiskBadge
                            category="Social"
                            level={pl.socialRisk}
                            points={pl.socialPoints}
                          />
                          <RiskBadge
                            category="Gameplay"
                            level={pl.gameplayRisk}
                            points={pl.gameplayPoints}
                          />
                        </div>
                      </td>

                      <td className="py-2.5 px-3 hidden lg:table-cell">
                        <div className="flex items-center gap-3 font-mono text-[11px] text-[#98a0b3] tabular-nums">
                          <span className="w-12">{formatPlaytime(pl.totalPlaytimeSeconds)}</span>
                          {pl.country && (
                            <span className="inline-flex items-center gap-1 text-[#636b7d]">
                              <Globe className="h-3 w-3" />
                              {pl.country}
                            </span>
                          )}
                          {pl.altCount > 0 && (
                            <span className="inline-flex items-center gap-1 text-indigo-300">
                              <Link2 className="h-3 w-3" />
                              {pl.altCount} alt
                            </span>
                          )}
                          {pl.proxy && (
                            <span className="inline-flex items-center gap-0.5 text-red-400">
                              <ShieldAlert className="h-3 w-3" />
                              VPN
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2.5 px-3 hidden md:table-cell font-mono text-[11px] text-[#98a0b3] tabular-nums">
                        <span>{formatRelativeTime(pl.lastSeen)}</span>
                        {pl.totalPunishments > 0 && (
                          <span className="ml-2 text-[10.5px] text-[#636b7d]">
                            · {pl.totalPunishments} sanction(s)
                          </span>
                        )}
                      </td>

                      <td
                        className="py-2.5 pl-3 pr-5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openInspector(pl.uuid, 'punish')}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-500/20 bg-red-500/[0.07] px-2.5 py-1 text-[11.5px] font-medium text-red-200 hover:bg-red-500/20 transition-colors cursor-pointer"
                          >
                            <Gavel className="h-3 w-3" />
                            <span>Punish</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openInspector(pl.uuid, 'overview')}
                            className="rounded-lg p-1 text-[#636b7d] group-hover:text-white transition-colors cursor-pointer"
                            aria-label="Inspect player"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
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
          <div className="flex items-center justify-between border-t border-white/[0.065] px-5 py-2.5 text-xs text-[#636b7d]">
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

      {/* Register Manual Player Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Register Player Record"
        subtitle="Pre-register an offline Java or Bedrock player by UUID."
        footer={
          <>
            <PillButton variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </PillButton>
            <PillButton
              variant="primary"
              size="sm"
              loading={creating}
              disabled={!newUuid.trim() || !newUsername.trim()}
              onClick={handleCreatePlayer}
            >
              Register Player
            </PillButton>
          </>
        }
      >
        <form onSubmit={handleCreatePlayer} className="space-y-3.5">
          <div>
            <label className="block text-xs text-[#98a0b3] mb-1">
              Minecraft Username (prefix . for Bedrock)
            </label>
            <input
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="e.g. Steve or .BedrockPlayer"
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs text-[#98a0b3] mb-1">
              Minecraft UUID (dashed or 32-hex)
            </label>
            <input
              type="text"
              required
              value={newUuid}
              onChange={(e) => setNewUuid(e.target.value)}
              placeholder="550e8400-e29b-41d4-a716-446655440000"
              className="w-full rounded-xl glass-input px-3.5 py-2 font-mono text-xs"
            />
          </div>
        </form>
      </Modal>
    </div>
  );
}
