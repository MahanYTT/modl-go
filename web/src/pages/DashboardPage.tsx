import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Gavel,
  Inbox,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import { formatPlaytime, formatRelativeTime, isBedrockPlayer } from '../lib/format';
import type { CommandCenterResponse } from '../lib/types';
import { SegmentedControl, SmoothAreaChart } from '../components/ui/Controls';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  StatusPill,
} from '../components/ui/Primitives';

export function DashboardPage() {
  const { user, openInspector, realtimeTick, presence } = useWorkstation();
  const navigate = useNavigate();

  const [period, setPeriod] = useState<'24h' | '7d' | '30d'>('7d');
  const [data, setData] = useState<CommandCenterResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, staffRes] = await Promise.all([
        apiFetch<any>(`/v1/panel/dashboard/command-center?period=${period}`),
        apiFetch<any>('/v1/panel/audit/staff-performance?period=30d').catch(() => null),
      ]);
      const rawStaff =
        Array.isArray(res?.staffLeaderboard) && res.staffLeaderboard.length > 0
          ? res.staffLeaderboard
          : Array.isArray(staffRes?.staff)
            ? staffRes.staff.map((s: any) => ({
                name: s.username || s.name || s.email || 'Staff',
                role: s.role || 'Staff',
                punishments: Number(
                  s.punishmentsIssued ?? s.totalPunishments ?? s.punishments ?? 0,
                ),
                resolvedTickets: Number(
                  s.ticketResponses ?? s.ticketsHandled ?? s.resolvedTickets ?? 0,
                ),
                totalActions: Number(
                  s.totalActions ??
                    Number(s.punishmentsIssued ?? 0) + Number(s.ticketResponses ?? 0),
                ),
              }))
            : [];
      setData({ ...res, staffLeaderboard: rawStaff });
    } catch {
      // keep prior state
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    loadData();
  }, [loadData, realtimeTick]);

  const kpis = data?.kpis;
  const chartSeriesData = useMemo(() => {
    const raw: any[] = Array.isArray((data as any)?.series)
      ? (data as any).series
      : data?.activitySeries || [];
    return raw.map((s: any) => ({
      label: s.label || s.bucket || '',
      reports: Number(
        s.reports ??
          Number(s.chatReports ?? 0) +
            Number(s.gameReports ?? 0) +
            Number(s.supportTickets ?? 0),
      ),
      punishments: Number(s.punishments ?? 0),
    }));
  }, [data]);

  const staffRosterDisplay = useMemo(() => {
    const list = Array.isArray(data?.staffLeaderboard) ? [...data.staffLeaderboard] : [];
    return list.slice(0, 5);
  }, [data?.staffLeaderboard, user]);

  const fresh = !!presence?.lastSync && presence.now - presence.lastSync <= 180000;
  if (loading && !data) return <div aria-label="Loading overview" className="space-y-4">
    {[110, 82, 272, 200].map(height => <div key={height} style={{height}} className="skeleton rounded-2xl" />)}
  </div>;
  const openReportsCount =
    (kpis?.openChatReports ?? 0) + (kpis?.openGameReports ?? 0);
  const activeSanctionsCount =
    (kpis?.activeBans ?? 0) + (kpis?.activeMutes ?? 0);

  return (
    <div className="space-y-4 animate-panel-in">
      {/* 1. CANDEL 1PX HAIRLINE KPI MATRIX (Single unified instrument strip — zero competing rainbow pills) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 hairline-matrix rounded-2xl overflow-hidden border border-white/[0.07]">
        <button
          type="button"
          onClick={() => navigate('/players?online=true')}
          className="hairline-cell p-4 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>{fresh ? 'Online players' : 'Awaiting player sync'}</span>
            <Users className="h-3.5 w-3.5 text-emerald-400/85" />
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {fresh ? presence.online : '—'}
          </div>
          <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-[#8993a8]">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <span>{kpis?.totalPlayers ?? 0} tracked profiles</span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/tickets')}
          className="hairline-cell p-4 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>Open Reports</span>
            <Inbox className="h-3.5 w-3.5 text-amber-400/85" />
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {openReportsCount}
          </div>
          <div className="mt-2 flex items-center gap-2 font-mono text-[11px] text-[#8993a8]">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
              {kpis?.openChatReports ?? 0} chat
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              {kpis?.openGameReports ?? 0} game
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/punishments?status=active')}
          className="hairline-cell p-4 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>Active Sanctions</span>
            <Gavel className="h-3.5 w-3.5 text-red-400/85" />
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {activeSanctionsCount}
          </div>
          <div className="mt-2 flex items-center gap-2 font-mono text-[11px] text-[#8993a8]">
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-red-400" />
              {kpis?.activeBans ?? 0} bans
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
              {kpis?.activeMutes ?? 0} mutes
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => navigate('/tickets?aiFlagged=true')}
          className="hairline-cell p-4 text-left hover:bg-white/[0.025] transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>AI Flags Today</span>
            <Bot className="h-3.5 w-3.5 text-indigo-400/85" />
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {kpis?.aiFlagsToday ?? 0}
          </div>
          <div className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-[#8993a8]">
            <Sparkles className="h-3 w-3 text-indigo-400" />
            <span>{kpis?.openAppeals ?? 0} open appeals</span>
          </div>
        </button>
      </div>

      {/* 2. COMPACT ONLINE PRESENCE BAR (Zero nested button bloat or ugly scrollbars) */}
      <GlassPanel className="px-4 py-3">
        <div className="flex items-center justify-between gap-3 mb-2.5">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#98a0b3]">
              {fresh ? 'Online in game' : 'Last known players'} ({data?.onlinePlayers?.length ?? 0})
            </h2>
          </div>
          <button
            type="button"
            onClick={() => navigate('/players')}
            className="inline-flex items-center gap-1 text-xs text-[#98a0b3] hover:text-white transition-colors cursor-pointer"
          >
            <span>Directory</span>
            <ArrowUpRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {!data?.onlinePlayers || data.onlinePlayers.length === 0 ? (
          <div className="flex items-center justify-between py-1 text-xs text-[#8993a8]">
            <span>No active player sessions on connected servers right now.</span>
            <button
              type="button"
              onClick={() => navigate('/players')}
              className="text-indigo-300 hover:text-white cursor-pointer"
            >
              Browse historical players →
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {data.onlinePlayers.map((pl) => {
              const bedrock = isBedrockPlayer(pl.username, pl.uuid);
              return (
                <div
                  key={pl.uuid}
                  onClick={() => openInspector(pl.uuid, 'overview')}
                  className="group inline-flex items-center gap-2.5 rounded-xl bg-white/[0.03] hover:bg-white/[0.06] px-2.5 py-1.5 transition-colors cursor-pointer"
                >
                  <McAvatar uuid={pl.uuid} username={pl.username} size={26} online />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-medium text-[#f4f5f7]">
                        {pl.username}
                      </span>
                      {bedrock && (
                        <span className="font-mono text-[9.5px] text-indigo-300/90">
                          BE
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-[#8993a8]">
                      {pl.server || 'survival'}
                      {pl.playtimeSec ? ` · ${formatPlaytime(pl.playtimeSec)}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openInspector(pl.uuid, 'punish');
                    }}
                    title={`Quick punish ${pl.username}`}
                    className="ml-0.5 rounded-md p-1 text-[#8993a8] opacity-60 group-hover:opacity-100 hover:bg-red-500/15 hover:text-red-300 transition-all cursor-pointer"
                  >
                    <Gavel className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </GlassPanel>

      {/* 3. SMOOTH MONOTONE VELOCITY CHART + STAFF ROSTER */}
      <div className="grid grid-cols-1 xl:grid-cols-[1.85fr_1fr] gap-4">
        <GlassPanel className="p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div>
              <h2 className="text-[13.5px] font-semibold text-[#f4f5f7]">
                Reports and sanctions
              </h2>
              <div className="mt-1 flex items-center gap-4 text-xs text-[#8993a8]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#6366f1]" />
                  <span>Reports & Tickets</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#ef4444]" />
                  <span>Sanctions Issued</span>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <SegmentedControl
                size="xs"
                value={period}
                onChange={setPeriod}
                items={[
                  { value: '24h', label: '24h' },
                  { value: '7d', label: '7d' },
                  { value: '30d', label: '30d' },
                ]}
              />
              <button
                type="button"
                onClick={loadData}
                title="Refresh metrics"
                className="rounded-lg p-1.5 text-[#8993a8] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <SmoothAreaChart
            height={196}
            data={chartSeriesData}
            series={[
              { key: 'reports', label: 'Reports', color: '#6366f1' },
              { key: 'punishments', label: 'Sanctions', color: '#ef4444' },
            ]}
          />
        </GlassPanel>

        {/* Active Staff Roster & 30d Output */}
        <GlassPanel className="p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-indigo-400" />
                <h2 className="text-[13.5px] font-semibold text-[#f4f5f7]">
                  Staff Activity (30d)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => navigate('/analytics')}
                className="text-xs text-[#98a0b3] hover:text-white transition-colors cursor-pointer"
              >
                Audit →
              </button>
            </div>

            <div className="divide-y divide-white/[0.05]">
              {!staffRosterDisplay.length && <p className="py-5 text-xs text-slate-400">No staff activity is available for this period.</p>}
              {staffRosterDisplay.map((st: any) => (
                <div
                  key={st.name}
                  onClick={() => navigate('/analytics')}
                  className="flex items-center justify-between gap-3 py-2.5 first:pt-0.5 hover:bg-white/[0.02] rounded-lg px-1.5 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <McAvatar username={st.name} size={26} />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-[#f4f5f7]">
                        {st.name}
                      </div>
                      <div className="font-mono text-[10.5px] text-[#8993a8]">
                        {st.punishments} sanctions · {st.resolvedTickets} {st.resolvedTickets === 1 ? 'reply' : 'replies'}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[#c8ceda] tabular-nums">
                    {st.totalActions}
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-4 pt-3 border-t border-white/[0.06] flex items-center justify-between text-[11.5px] text-[#8993a8]">
            <span>Staff activity · 30 days</span>
            <button
              type="button"
              onClick={() => navigate('/settings?tab=staff')}
              className="text-[#98a0b3] hover:text-white cursor-pointer"
            >
              Manage Roster →
            </button>
          </div>
        </GlassPanel>
      </div>

      {/* 4. LIVE MODERATION & TRIAGE FEED */}
      <GlassPanel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2">
          <div>
            <h2 className="text-[13.5px] font-semibold text-[#f4f5f7]">
              Recent activity
            </h2>
            <p className="text-xs text-[#8993a8]">
              Incoming player reports, issued sanctions, and staff actions
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <PillButton
              variant="ghost"
              size="xs"
              onClick={() => navigate('/tickets?bucket=chat')}
            >
              Chat Queue
            </PillButton>
            <PillButton
              variant="ghost"
              size="xs"
              onClick={() => navigate('/tickets?bucket=player')}
            >
              Game Queue
            </PillButton>
          </div>
        </div>

        {!data?.liveFeed || data.liveFeed.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title="All quiet on OrbitalSMP"
            description="Incoming reports, sanctions, and staff actions appear here in real time."
          />
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {data.liveFeed.map((item: any) => {
              const kindStr = String(item.kind || '');
              const isReport =
                kindStr.includes('report') ||
                kindStr === 'ticket' ||
                kindStr === 'appeal';
              const isPun = kindStr === 'punishment';
              const rawTag =
                item.subType ||
                (kindStr === 'chat_report'
                  ? 'Chat'
                  : kindStr === 'game_report'
                    ? 'Game'
                    : kindStr === 'appeal'
                      ? 'Appeal'
                      : item.status || item.severity || kindStr);
              const badgeLabel =
                String(rawTag).charAt(0).toUpperCase() + String(rawTag).slice(1);
              const tsVal = item.timestampMs ?? item.timestamp;

              return (
                <div
                  key={`${item.kind}-${item.id}`}
                  onClick={() => {
                    if (item.ticketId) {
                      navigate(`/tickets?id=${encodeURIComponent(item.ticketId)}`);
                    } else if (item.targetUuid) {
                      openInspector(item.targetUuid, 'overview');
                    }
                  }}
                  className="group flex items-center justify-between gap-3 py-2.5 hover:bg-white/[0.02] px-2 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {item.targetUuid ? (
                      <McAvatar
                        uuid={item.targetUuid}
                        username={item.targetName}
                        size={30}
                      />
                    ) : (
                      <div className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[7px] bg-white/[0.035] ring-1 ring-white/[0.07]">
                        {isReport ? (
                          <Inbox className="h-3.5 w-3.5 text-amber-400" />
                        ) : isPun ? (
                          <Gavel className="h-3.5 w-3.5 text-red-400" />
                        ) : (
                          <Activity className="h-3.5 w-3.5 text-indigo-400" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-[#f4f5f7]">
                          {item.title}
                        </span>
                        <StatusPill
                          tone={
                            isPun
                              ? badgeLabel.toLowerCase() === 'pardoned'
                                ? 'emerald'
                                : 'crimson'
                              : isReport
                                ? badgeLabel.toLowerCase() === 'chat'
                                  ? 'indigo'
                                : 'amber'
                                : 'neutral'
                          }
                        >
                          {badgeLabel}
                        </StatusPill>
                        {typeof item.aiConfidence === 'number' &&
                          item.aiConfidence > 0 && (
                            <span className="font-mono text-[10.5px] text-indigo-300">
                              {Math.round(item.aiConfidence * 100)}% AI
                            </span>
                          )}
                      </div>
                      <div className="truncate text-xs text-[#8993a8]">
                        {item.subtitle || `Actor: ${item.actor}`}
                      </div>
                    </div>
                  </div>

                  <div
                    className="flex items-center gap-2 shrink-0"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <span className="font-mono text-[11px] text-[#8993a8] tabular-nums">
                      {formatRelativeTime(tsVal)}
                    </span>
                    {item.ticketId ? (
                      <PillButton
                        variant="indigo"
                        size="xs"
                        onClick={() =>
                          navigate(`/tickets?id=${encodeURIComponent(item.ticketId!)}`)
                        }
                      >
                        Triage
                      </PillButton>
                    ) : (
                      item.targetUuid && (
                        <PillButton
                          variant="quiet"
                          size="xs"
                          onClick={() => openInspector(item.targetUuid!, 'overview')}
                        >
                          Inspect
                        </PillButton>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassPanel>
    </div>
  );
}
