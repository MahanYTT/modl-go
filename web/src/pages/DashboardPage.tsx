import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowUpRight,
  Bot,
  Gavel,
  Inbox,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import { formatPlaytime, formatRelativeTime } from '../lib/format';
import type { CommandCenterResponse } from '../lib/types';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  StatusPill,
} from '../components/ui/Primitives';

export function DashboardPage() {
  const { openInspector, realtimeTick } = useWorkstation();
  const navigate = useNavigate();

  const [period, setPeriod] = useState<'24h' | '7d' | '30d'>('7d');
  const [data, setData] = useState<CommandCenterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [res, staffRes] = await Promise.all([
        apiFetch<any>(`/v1/panel/dashboard/command-center?period=${period}`),
        apiFetch<any>('/v1/panel/audit/staff-performance?period=30d').catch(() => null),
      ]);
      const rawStaff = Array.isArray(res?.staffLeaderboard) && res.staffLeaderboard.length > 0
        ? res.staffLeaderboard
        : Array.isArray(staffRes?.staff)
          ? staffRes.staff.map((s: any) => ({
              name: s.username || s.name || s.email || 'Staff',
              punishments: Number(s.totalPunishments ?? s.punishments ?? 0),
              resolvedTickets: Number(s.ticketsHandled ?? s.resolvedTickets ?? 0),
              totalActions:
                Number(s.totalPunishments ?? s.punishments ?? 0) +
                Number(s.ticketsHandled ?? s.resolvedTickets ?? 0),
            })).filter((s: any) => s.totalActions > 0)
          : [];
      setData({ ...res, staffLeaderboard: rawStaff });
    } catch {
      // keep prior data
    } finally {
      setLoading(false);
    }
  }, [period]);

  useEffect(() => {
    loadData();
  }, [loadData, realtimeTick]);

  const kpis = data?.kpis;
  const series = useMemo<Array<{ bucket: string; label: string; timestamp: number; punishments: number; reports: number }>>(() => {
    const raw: any[] = Array.isArray((data as any)?.series) ? (data as any).series : (data?.activitySeries || []);
    return raw.map((s: any) => ({
      bucket: s.bucket,
      label: s.label,
      timestamp: Number(s.timestampMs ?? s.timestamp ?? 0),
      punishments: Number(s.punishments ?? 0),
      reports: Number(
        s.reports ??
          (Number(s.chatReports ?? 0) +
            Number(s.gameReports ?? 0) +
            Number(s.supportTickets ?? 0)),
      ),
    }));
  }, [data]);

  // Build SVG path geometry for interactive activity chart
  const chartGeom = useMemo(() => {
    const W = 720;
    const H = 200;
    const padL = 28;
    const padR = 14;
    const padT = 16;
    const padB = 26;
    const innerW = W - padL - padR;
    const innerH = H - padT - padB;

    if (series.length === 0) {
      return { W, H, padL, padT, innerW, innerH, maxVal: 1, pts: [] };
    }

    const maxVal = Math.max(
      4,
      ...series.map((s) => Math.max(s.punishments, s.reports)),
    );
    const pts = series.map((s, idx) => {
      const x =
        padL +
        (series.length === 1 ? innerW / 2 : (idx / (series.length - 1)) * innerW);
      const yPun = padT + innerH - (s.punishments / maxVal) * innerH;
      const yRep = padT + innerH - (s.reports / maxVal) * innerH;
      return { ...s, x, yPun, yRep };
    });

    const linePath = (key: 'yPun' | 'yRep') =>
      pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p[key].toFixed(1)}`).join(' ');

    const areaPath = (key: 'yPun' | 'yRep') => {
      if (pts.length === 0) return '';
      const base = padT + innerH;
      return `${linePath(key)} L${pts[pts.length - 1].x.toFixed(1)},${base} L${pts[0].x.toFixed(1)},${base} Z`;
    };

    return {
      W,
      H,
      padL,
      padT,
      innerW,
      innerH,
      maxVal,
      pts,
      punLine: linePath('yPun'),
      punArea: areaPath('yPun'),
      repLine: linePath('yRep'),
      repArea: areaPath('yRep'),
    };
  }, [series]);

  const activePoint =
    hoverIdx !== null && chartGeom.pts[hoverIdx] ? chartGeom.pts[hoverIdx] : null;

  return (
    <div className="space-y-5 animate-panel-in">
      {/* 1. LIVE KPI STRIP (JetBrains Mono Tabular Counters) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <GlassPanel
          onClick={() => navigate('/players?online=true')}
          className="p-4 cursor-pointer hover:bg-white/[0.045] transition-all group"
        >
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>Online Players</span>
            <Users className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums">
              {kpis?.onlinePlayers ?? 0}
            </span>
            <StatusPill tone="emerald" dot pulse={(kpis?.onlinePlayers ?? 0) > 0}>
              <span className="font-mono">{kpis?.totalPlayers ?? 0} tracked</span>
            </StatusPill>
          </div>
        </GlassPanel>

        <GlassPanel
          onClick={() => navigate('/tickets')}
          className="p-4 cursor-pointer hover:bg-white/[0.045] transition-all group"
        >
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>Open Chat / Game Reports</span>
            <Inbox className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums">
              {(kpis?.openChatReports ?? 0) + (kpis?.openGameReports ?? 0)}
            </span>
            <div className="flex items-center gap-1 font-mono text-[10px]">
              <StatusPill tone="indigo">{kpis?.openChatReports ?? 0} chat</StatusPill>
              <StatusPill tone="amber">{kpis?.openGameReports ?? 0} game</StatusPill>
            </div>
          </div>
        </GlassPanel>

        <GlassPanel
          onClick={() => navigate('/punishments?status=active')}
          className="p-4 cursor-pointer hover:bg-white/[0.045] transition-all group"
        >
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>Active Bans & Mutes</span>
            <Gavel className="h-4 w-4 text-red-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums">
              {(kpis?.activeBans ?? 0) + (kpis?.activeMutes ?? 0)}
            </span>
            <div className="flex items-center gap-1 font-mono text-[10px]">
              <StatusPill tone="crimson">{kpis?.activeBans ?? 0} bans</StatusPill>
              <StatusPill tone="amber">{kpis?.activeMutes ?? 0} mutes</StatusPill>
            </div>
          </div>
        </GlassPanel>

        <GlassPanel
          onClick={() => navigate('/tickets?aiFlagged=true')}
          className="p-4 cursor-pointer hover:bg-white/[0.045] transition-all group"
        >
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>AI Flags Today</span>
            <Bot className="h-4 w-4 text-indigo-400" />
          </div>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono text-2xl sm:text-3xl font-bold text-white tabular-nums">
              {kpis?.aiFlagsToday ?? 0}
            </span>
            <StatusPill tone="indigo">
              <Sparkles className="h-3 w-3" />
              <span>{kpis?.openAppeals ?? 0} appeals</span>
            </StatusPill>
          </div>
        </GlassPanel>
      </div>

      {/* 2. QUICK ONLINE PLAYERS STRIP (mc-heads.net/avatar/<uuid>/64 + 1-click Inspect / Punish) */}
      <GlassPanel className="p-4">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-white">
              Online Players ({data?.onlinePlayers?.length ?? 0})
            </h2>
          </div>
          <PillButton
            variant="ghost"
            size="xs"
            onClick={() => navigate('/players')}
            rightIcon={<ArrowUpRight className="h-3 w-3" />}
          >
            Full Directory
          </PillButton>
        </div>

        {!data?.onlinePlayers || data.onlinePlayers.length === 0 ? (
          <div className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-4 py-3 text-xs text-[#6c7486]">
            <span>
              No players currently online on connected Minecraft instances. Search historical players in the directory.
            </span>
            <PillButton
              variant="ghost"
              size="xs"
              onClick={() => navigate('/players')}
            >
              Browse Players
            </PillButton>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
            {data.onlinePlayers.map((pl) => (
              <div
                key={pl.uuid}
                className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.025] px-3 py-2 shrink-0 hover:bg-white/[0.05] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => openInspector(pl.uuid, 'overview')}
                  className="flex items-center gap-2.5 text-left cursor-pointer"
                >
                  <McAvatar uuid={pl.uuid} username={pl.username} size={34} online />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      {pl.username}
                    </div>
                    <div className="font-mono text-[10px] text-[#6c7486]">
                      {pl.server || 'survival'}
                      {pl.playtimeSec ? ` · ${formatPlaytime(pl.playtimeSec)}` : ''}
                    </div>
                  </div>
                </button>
                <div className="flex items-center gap-1 pl-1">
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
                    onClick={() => openInspector(pl.uuid, 'punish')}
                  >
                    Punish
                  </PillButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </GlassPanel>

      {/* 3. INTERACTIVE ACTIVITY CHART + STAFF LEADERBOARD */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <GlassPanel className="xl:col-span-2 p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Moderation Velocity · Punishments & Reports
              </h2>
              <div className="mt-0.5 flex items-center gap-4 text-xs text-[#6c7486]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-red-400" />
                  Punishments
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-indigo-400" />
                  Reports & Tickets
                </span>
                {activePoint && (
                  <span className="font-mono text-[11px] text-white">
                    {activePoint.label}:{' '}
                    <span className="text-red-300">{activePoint.punishments} pun</span> ·{' '}
                    <span className="text-indigo-300">{activePoint.reports} rep</span>
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              <div className="flex items-center rounded-full border border-white/[0.08] bg-white/[0.025] p-0.5">
                {(['24h', '7d', '30d'] as const).map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={`rounded-full px-3 py-1 font-mono text-[11px] transition-all cursor-pointer ${
                      period === p
                        ? 'bg-white/[0.12] text-white font-semibold'
                        : 'text-[#6c7486] hover:text-white'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={loadData}
                title="Refresh metrics"
                className="rounded-full p-2 text-[#6c7486] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          <div className="relative w-full overflow-hidden">
            <svg
              viewBox={`0 0 ${chartGeom.W} ${chartGeom.H}`}
              className="w-full h-52 select-none"
              onMouseLeave={() => setHoverIdx(null)}
            >
              <defs>
                <linearGradient id="punGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#ef4444" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="#ef4444" stopOpacity="0.0" />
                </linearGradient>
                <linearGradient id="repGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#6366f1" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="#6366f1" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {/* Subtle horizontal reference lines */}
              {[0, 0.5, 1].map((ratio) => {
                const y = chartGeom.padT + chartGeom.innerH * ratio;
                const val = Math.round(chartGeom.maxVal * (1 - ratio));
                return (
                  <g key={ratio}>
                    <line
                      x1={chartGeom.padL}
                      y1={y}
                      x2={chartGeom.W - 14}
                      y2={y}
                      stroke="rgba(255,255,255,0.06)"
                      strokeDasharray="3 3"
                    />
                    <text
                      x={4}
                      y={y + 3}
                      fill="#6c7486"
                      fontSize="9"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {val}
                    </text>
                  </g>
                );
              })}

              {chartGeom.repArea && (
                <path d={chartGeom.repArea} fill="url(#repGrad)" />
              )}
              {chartGeom.punArea && (
                <path d={chartGeom.punArea} fill="url(#punGrad)" />
              )}
              {chartGeom.repLine && (
                <path
                  d={chartGeom.repLine}
                  fill="none"
                  stroke="#6366f1"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              )}
              {chartGeom.punLine && (
                <path
                  d={chartGeom.punLine}
                  fill="none"
                  stroke="#ef4444"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              )}

              {/* Hover Crosshair & Hit Targets */}
              {chartGeom.pts.map((pt, idx) => {
                const step =
                  chartGeom.pts.length > 1
                    ? chartGeom.innerW / (chartGeom.pts.length - 1)
                    : chartGeom.innerW;
                const showLabel =
                  chartGeom.pts.length <= 8 ||
                  idx % Math.ceil(chartGeom.pts.length / 6) === 0 ||
                  idx === chartGeom.pts.length - 1;

                return (
                  <g key={pt.bucket}>
                    {hoverIdx === idx && (
                      <>
                        <line
                          x1={pt.x}
                          y1={chartGeom.padT}
                          x2={pt.x}
                          y2={chartGeom.padT + chartGeom.innerH}
                          stroke="rgba(255,255,255,0.22)"
                          strokeWidth="1"
                        />
                        <circle
                          cx={pt.x}
                          cy={pt.yRep}
                          r="4"
                          fill="#6366f1"
                          stroke="#0c0f14"
                          strokeWidth="1.5"
                        />
                        <circle
                          cx={pt.x}
                          cy={pt.yPun}
                          r="4"
                          fill="#ef4444"
                          stroke="#0c0f14"
                          strokeWidth="1.5"
                        />
                      </>
                    )}
                    {showLabel && (
                      <text
                        x={pt.x}
                        y={chartGeom.H - 6}
                        textAnchor="middle"
                        fill="#6c7486"
                        fontSize="9.5"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {pt.label}
                      </text>
                    )}
                    <rect
                      x={pt.x - step / 2}
                      y={0}
                      width={Math.max(10, step)}
                      height={chartGeom.H}
                      fill="transparent"
                      onMouseEnter={() => setHoverIdx(idx)}
                    />
                  </g>
                );
              })}
            </svg>
          </div>
        </GlassPanel>

        {/* Staff Leaderboard (30d) */}
        <GlassPanel className="p-5 flex flex-col">
          <div className="flex items-center justify-between mb-3.5">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" />
              <h2 className="text-sm font-semibold text-white">Staff Activity (30d)</h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/analytics')}
              className="text-[11px] text-indigo-400 hover:text-indigo-300 cursor-pointer"
            >
              Analytics →
            </button>
          </div>

          {!data?.staffLeaderboard || data.staffLeaderboard.length === 0 ? (
            <EmptyState
              icon={<Trophy className="h-5 w-5" />}
              title="No actions logged yet"
              description="Resolved tickets and punishments issued by staff appear here."
            />
          ) : (
            <div className="space-y-2.5 flex-1">
              {data.staffLeaderboard.map((st, idx) => (
                <div
                  key={st.name}
                  className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white/[0.06] font-mono text-[11px] font-semibold text-[#a1a8b8]">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-white">
                        {st.name}
                      </div>
                      <div className="font-mono text-[10px] text-[#6c7486]">
                        {st.punishments} punishments · {st.resolvedTickets} tickets
                      </div>
                    </div>
                  </div>
                  <span className="font-mono text-xs font-bold text-indigo-300 tabular-nums">
                    {st.totalActions}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* 4. LIVE MODERATION & TRIAGE FEED */}
      <GlassPanel className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3.5">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Live Moderation & Triage Feed
            </h2>
            <p className="text-xs text-[#6c7486]">
              Real-time stream of reports, issued sanctions, and audit actions with 1-click triage
            </p>
          </div>
          <div className="flex items-center gap-2">
            <PillButton
              variant="ghost"
              size="xs"
              onClick={() => navigate('/tickets?bucket=chat')}
              icon={<MessageSquareWarning className="h-3.5 w-3.5 text-indigo-400" />}
            >
              Chat Reports
            </PillButton>
            <PillButton
              variant="ghost"
              size="xs"
              onClick={() => navigate('/tickets?bucket=player')}
              icon={<ShieldAlert className="h-3.5 w-3.5 text-amber-400" />}
            >
              Game Reports
            </PillButton>
          </div>
        </div>

        {!data?.liveFeed || data.liveFeed.length === 0 ? (
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title="All quiet on OrbitalSMP"
            description="Incoming /report submissions, punishments, and staff actions stream here live."
          />
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {data.liveFeed.map((item: any) => {
              const kindStr = String(item.kind || '');
              const isReport = kindStr.includes('report') || kindStr === 'ticket' || kindStr === 'appeal';
              const isPun = kindStr === 'punishment';
              const badgeLabel =
                item.subType ||
                (kindStr === 'chat_report'
                  ? 'chat'
                  : kindStr === 'game_report'
                    ? 'game'
                    : kindStr === 'appeal'
                      ? 'appeal'
                      : item.status || item.severity || kindStr);
              const tsVal = item.timestampMs ?? item.timestamp;
              return (
                <div
                  key={`${item.kind}-${item.id}`}
                  className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 py-3 first:pt-1 last:pb-1"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {item.targetUuid ? (
                      <McAvatar
                        uuid={item.targetUuid}
                        username={item.targetName}
                        size={34}
                      />
                    ) : (
                      <div className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-lg border border-white/[0.09] bg-white/[0.03]">
                        {isReport ? (
                          <Inbox className="h-4 w-4 text-amber-400" />
                        ) : isPun ? (
                          <Gavel className="h-4 w-4 text-red-400" />
                        ) : (
                          <Activity className="h-4 w-4 text-indigo-400" />
                        )}
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-xs font-semibold text-white">
                          {item.title}
                        </span>
                        <StatusPill
                          tone={
                            isPun
                              ? badgeLabel === 'pardoned'
                                ? 'emerald'
                                : 'crimson'
                              : isReport
                                ? badgeLabel === 'chat'
                                  ? 'indigo'
                                  : 'amber'
                                : 'neutral'
                          }
                        >
                          {badgeLabel}
                        </StatusPill>
                        {typeof item.aiConfidence === 'number' && item.aiConfidence > 0 && (
                          <StatusPill tone="indigo">
                            AI {Math.round(item.aiConfidence * 100)}%
                          </StatusPill>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-[#6c7486]">
                        {item.subtitle || `Actor: ${item.actor}`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-auto">
                    <span className="font-mono text-[11px] text-[#6c7486]">
                      {formatRelativeTime(tsVal)}
                    </span>
                    {item.ticketId && (
                      <PillButton
                        variant="indigo"
                        size="xs"
                        onClick={() =>
                          navigate(`/tickets?id=${encodeURIComponent(item.ticketId!)}`)
                        }
                      >
                        Triage
                      </PillButton>
                    )}
                    {item.targetUuid && (
                      <PillButton
                        variant="ghost"
                        size="xs"
                        onClick={() => openInspector(item.targetUuid!, 'overview')}
                      >
                        Inspect
                      </PillButton>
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
