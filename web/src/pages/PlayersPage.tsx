import React, { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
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

  // Add manual player modal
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
    }, 100);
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

  const quickFilters = [
    {
      id: 'all',
      label: `All (${summary.total ?? 0})`,
      active: !onlineFilter && !riskFilter,
      onClick: () => {
        setOnlineFilter('');
        setRiskFilter('');
        setPage(1);
        setSearchParams({});
      },
    },
    {
      id: 'online',
      label: `Online (${summary.online ?? 0})`,
      active: onlineFilter === 'true',
      onClick: () => {
        setOnlineFilter(onlineFilter === 'true' ? '' : 'true');
        setPage(1);
      },
    },
    {
      id: 'flagged',
      label: `Flagged Risk (${summary.flaggedRisk ?? 0})`,
      active: riskFilter === 'flagged',
      onClick: () => {
        setRiskFilter(riskFilter === 'flagged' ? '' : 'flagged');
        setPage(1);
      },
    },
    {
      id: 'banned',
      label: `Active Ban (${summary.activeBans ?? 0})`,
      active: riskFilter === 'banned',
      onClick: () => {
        setRiskFilter(riskFilter === 'banned' ? '' : 'banned');
        setPage(1);
      },
    },
    {
      id: 'muted',
      label: `Active Mute (${summary.activeMutes ?? 0})`,
      active: riskFilter === 'muted',
      onClick: () => {
        setRiskFilter(riskFilter === 'muted' ? '' : 'muted');
        setPage(1);
      },
    },
    {
      id: 'habitual',
      label: 'Habitual Offenders',
      active: riskFilter === 'habitual',
      onClick: () => {
        setRiskFilter(riskFilter === 'habitual' ? '' : 'habitual');
        setPage(1);
      },
    },
  ];

  return (
    <div className="space-y-4 animate-panel-in">
      {/* Search & Filter Toolbar */}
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
              placeholder="Search Java names, Bedrock .Names, UUIDs, historical aliases, or IPs…"
              className="w-full rounded-full glass-input pl-10 pr-4 py-2 text-xs sm:text-sm"
            />
          </div>

          <div className="flex items-center gap-2">
            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              className="rounded-full glass-input px-3.5 py-2 text-xs bg-[#12161f]"
            >
              <option value="">Sort: Online & Recent</option>
              <option value="playtime">Sort: Playtime</option>
              <option value="risk">Sort: Risk Points</option>
              <option value="punishments">Sort: Punishments</option>
              <option value="name">Sort: Username A–Z</option>
            </select>

            <PillButton
              variant="ghost"
              size="sm"
              onClick={loadPlayers}
              icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
            >
              Refresh
            </PillButton>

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

        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {quickFilters.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={f.onClick}
              className={`rounded-full px-3 py-1 text-xs font-medium whitespace-nowrap transition-all cursor-pointer ${
                f.active
                  ? 'bg-indigo-500/20 text-indigo-200 border border-indigo-400/40'
                  : 'bg-white/[0.03] text-[#a1a8b8] border border-white/[0.07] hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </GlassPanel>

      {/* Players Directory Table */}
      <GlassPanel className="overflow-hidden">
        {loading && players.length === 0 ? (
          <div className="py-16 text-center text-xs text-[#6c7486]">
            Loading player records…
          </div>
        ) : players.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" />}
            title="No matching players found"
            description="Try searching by partial username, Floodgate .Name prefix, dashed/undashed UUID, or IP address."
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
                <tr className="border-b border-white/[0.07] text-[11px] font-semibold uppercase tracking-wider text-[#6c7486]">
                  <th className="py-3 pl-5 pr-3">Player</th>
                  <th className="py-3 px-3">Status & Server</th>
                  <th className="py-3 px-3">Offender Risk</th>
                  <th className="py-3 px-3 hidden lg:table-cell">Telemetry</th>
                  <th className="py-3 px-3 hidden md:table-cell">Last Seen</th>
                  <th className="py-3 pl-3 pr-5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-xs">
                {players.map((pl) => {
                  const bedrock = isBedrockPlayer(pl.username, pl.uuid);
                  return (
                    <tr
                      key={pl.uuid}
                      onClick={() => openInspector(pl.uuid, 'overview')}
                      className="hover:bg-white/[0.035] transition-colors cursor-pointer group"
                    >
                      <td className="py-3 pl-5 pr-3">
                        <div className="flex items-center gap-3">
                          <McAvatar
                            uuid={pl.uuid}
                            username={pl.username}
                            size={36}
                            online={pl.online}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-semibold text-white">
                                {pl.username}
                              </span>
                              {bedrock && (
                                <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[9px] text-indigo-300">
                                  BEDROCK
                                </span>
                              )}
                              {pl.activeBan && (
                                <StatusPill tone="crimson">BANNED</StatusPill>
                              )}
                              {pl.activeMute && (
                                <StatusPill tone="amber">MUTED</StatusPill>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-[#6c7486]">
                              {shortUuid(pl.uuid)}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <StatusPill
                          tone={pl.online ? 'emerald' : 'neutral'}
                          dot
                          pulse={pl.online}
                        >
                          {pl.online
                            ? pl.lastServer || 'Online'
                            : pl.lastServer
                              ? `Offline · ${pl.lastServer}`
                              : 'Offline'}
                        </StatusPill>
                      </td>

                      <td className="py-3 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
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

                      <td className="py-3 px-3 hidden lg:table-cell">
                        <div className="flex items-center gap-3 font-mono text-[11px] text-[#a1a8b8]">
                          <span>{formatPlaytime(pl.totalPlaytimeSeconds)}</span>
                          {pl.country && (
                            <span className="inline-flex items-center gap-1 text-[#6c7486]">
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

                      <td className="py-3 px-3 hidden md:table-cell font-mono text-[11px] text-[#a1a8b8]">
                        <div>{formatRelativeTime(pl.lastSeen)}</div>
                        {pl.totalPunishments > 0 && (
                          <div className="text-[10px] text-[#6c7486]">
                            {pl.totalPunishments} record(s)
                          </div>
                        )}
                      </td>

                      <td
                        className="py-3 pl-3 pr-5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <PillButton
                            variant="ghost"
                            size="xs"
                            onClick={() => openInspector(pl.uuid, 'overview')}
                          >
                            Inspect
                          </PillButton>
                          <PillButton
                            variant="danger"
                            size="xs"
                            icon={<Gavel className="h-3 w-3" />}
                            onClick={() => openInspector(pl.uuid, 'punish')}
                          >
                            Punish
                          </PillButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Footer */}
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

      {/* Register Manual Player Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Register Player Record"
        subtitle="Pre-register an offline Java or Bedrock player by UUID to issue sanctions or link staff accounts."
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
            <label className="block text-xs text-[#a1a8b8] mb-1">
              Minecraft Username (prefix . for Bedrock/Floodgate)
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
            <label className="block text-xs text-[#a1a8b8] mb-1">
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
