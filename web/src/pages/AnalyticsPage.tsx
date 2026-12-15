import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Clock,
  Globe,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import { formatTimestamp } from '../lib/format';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  Modal,
  StatusPill,
} from '../components/ui/Primitives';

export function AnalyticsPage() {
  const { toast, refreshLiveKpis } = useWorkstation();
  const [period, setPeriod] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [overview, setOverview] = useState<any | null>(null);
  const [punStats, setPunStats] = useState<any | null>(null);
  const [tktStats, setTktStats] = useState<any | null>(null);
  const [playerStats, setPlayerStats] = useState<any | null>(null);
  const [staffPerf, setStaffPerf] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  // Audit log filters
  const [auditSearch, setAuditSearch] = useState('');
  const [auditLevel, setAuditLevel] = useState<'all' | 'info' | 'warn' | 'error'>('all');

  // Staff Drilldown & Emergency Rollback modal
  const [drillStaff, setDrillStaff] = useState<string | null>(null);
  const [staffDetail, setStaffDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rollbackReason, setRollbackReason] = useState('');
  const [rollbackBusy, setRollbackBusy] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([
      apiFetch<any>('/v1/panel/analytics/overview')
        .then((r) => setOverview(r?.overview?.[period] || r?.overview?.['30d'] || r))
        .catch(() => {}),
      apiFetch<any>(`/v1/panel/analytics/punishments?period=${period}`)
        .then(setPunStats)
        .catch(() => {}),
      apiFetch<any>(`/v1/panel/analytics/tickets?period=${period}`)
        .then(setTktStats)
        .catch(() => {}),
      apiFetch<any>(`/v1/panel/analytics/player-activity?period=${period}`)
        .then(setPlayerStats)
        .catch(() => {}),
      apiFetch<any>(`/v1/panel/audit/staff-performance?period=${period}`)
        .then((r) =>
          setStaffPerf(Array.isArray(r?.staff) ? r.staff : Array.isArray(r) ? r : []),
        )
        .catch(() => {}),
      apiFetch<any>('/v1/panel/logs?limit=120')
        .then((r) => setAuditLogs(Array.isArray(r?.logs) ? r.logs : []))
        .catch(() => {}),
    ]);
    setLoading(false);
  }, [period]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const openStaffDrilldown = useCallback(
    async (username: string) => {
      if (!username) return;
      setDrillStaff(username);
      setDetailLoading(true);
      try {
        const res = await apiFetch<any>(
          `/v1/panel/audit/staff/${encodeURIComponent(username)}/details?period=${period}`,
        );
        setStaffDetail(res);
      } catch (err: any) {
        toast({
          title: `Could not load details for ${username}`,
          description: err?.message,
          tone: 'error',
        });
      } finally {
        setDetailLoading(false);
      }
    },
    [period, toast],
  );

  const handleRollbackSingle = async (punishmentId: string) => {
    if (!drillStaff) return;
    setRollbackBusy(true);
    try {
      await apiFetch(
        `/v1/panel/audit/punishments/${encodeURIComponent(punishmentId)}/rollback`,
        {
          method: 'POST',
          body: {
            reason: rollbackReason.trim() || 'Rolled back via Staff Audit Drilldown',
          },
        },
      );
      toast({
        title: `Rolled back punishment #${punishmentId}`,
        tone: 'success',
      });
      await openStaffDrilldown(drillStaff);
      await loadAll();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({ title: 'Rollback failed', description: err?.message, tone: 'error' });
    } finally {
      setRollbackBusy(false);
    }
  };

  const handleRollbackStaffWindow = async (hours?: number) => {
    if (!drillStaff) return;
    setRollbackBusy(true);
    try {
      let res: any;
      if (hours) {
        const endIso = new Date().toISOString();
        const startIso = new Date(Date.now() - hours * 3_600_000).toISOString();
        res = await apiFetch(
          `/v1/panel/audit/staff/${encodeURIComponent(drillStaff)}/rollback-date-range`,
          {
            method: 'POST',
            body: {
              startDate: startIso,
              endDate: endIso,
              reason:
                rollbackReason.trim() ||
                `Emergency ${hours}h rollback for ${drillStaff}`,
            },
          },
        );
      } else {
        res = await apiFetch(
          `/v1/panel/audit/staff/${encodeURIComponent(drillStaff)}/rollback-all`,
          {
            method: 'POST',
            body: {
              reason:
                rollbackReason.trim() || `Emergency full rollback for ${drillStaff}`,
            },
          },
        );
      }
      toast({
        title: res?.message || 'Emergency rollback executed',
        tone: 'success',
      });
      await openStaffDrilldown(drillStaff);
      await loadAll();
      await refreshLiveKpis();
    } catch (err: any) {
      toast({ title: 'Rollback failed', description: err?.message, tone: 'error' });
    } finally {
      setRollbackBusy(false);
    }
  };

  const byType: Array<{ type: string; count: number }> = Array.isArray(
    punStats?.byType,
  )
    ? punStats.byType
    : [];
  const byCategory: Array<{ category: string; count: number }> = Array.isArray(
    tktStats?.byCategory,
  )
    ? tktStats.byCategory
    : [];
  const avgResByCat: Array<{ category: string; avgHours: number }> = Array.isArray(
    tktStats?.avgResolutionByCategory,
  )
    ? tktStats.avgResolutionByCategory
    : [];
  const byCountry: Array<{ country: string; count: number }> = Array.isArray(
    playerStats?.loginsByCountry,
  )
    ? playerStats.loginsByCountry
    : [];

  // Merge daily sanctions & daily tickets into a unified chronological bar series
  const dailySeries = useMemo(() => {
    const map = new Map<string, { date: string; punishments: number; tickets: number }>();
    const pDays = Array.isArray(punStats?.dailyPunishments)
      ? punStats.dailyPunishments
      : [];
    const tDays = Array.isArray(tktStats?.dailyTickets)
      ? tktStats.dailyTickets
      : [];
    for (const d of pDays) {
      if (!d?.date) continue;
      map.set(d.date, {
        date: d.date,
        punishments: Number(d.count || 0),
        tickets: 0,
      });
    }
    for (const d of tDays) {
      if (!d?.date) continue;
      const cur = map.get(d.date) || { date: d.date, punishments: 0, tickets: 0 };
      cur.tickets = Number(d.count || 0);
      map.set(d.date, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-14);
  }, [punStats, tktStats]);

  const maxDaily = Math.max(
    1,
    ...dailySeries.map((d) => d.punishments + d.tickets),
  );
  const maxType = Math.max(1, ...byType.map((x) => Number(x.count || 0)));
  const maxCat = Math.max(1, ...byCategory.map((x) => Number(x.count || 0)));

  const staffRows = useMemo(() => {
    if (staffPerf.length > 0) {
      return staffPerf.map((s: any) => ({
        username: s.username || s.name || s.email || 'Staff',
        role: s.role || 'Staff',
        punishments: Number(s.punishmentsIssued ?? s.totalPunishments ?? 0),
        ticketReplies: Number(s.ticketResponses ?? 0),
        totalActions: Number(s.totalActions ?? 0),
      }));
    }
    if (Array.isArray(punStats?.byStaff)) {
      return punStats.byStaff.map((s: any) => ({
        username: s.username || s.staff || s.name || 'Staff',
        role: 'Moderator',
        punishments: Number(s.count ?? 0),
        ticketReplies: 0,
        totalActions: Number(s.count ?? 0),
      }));
    }
    return [];
  }, [staffPerf, punStats]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return auditLogs.filter((lg: any) => {
      const lv = String(lg.level || 'info').toLowerCase();
      if (auditLevel !== 'all' && lv !== auditLevel) return false;
      if (!q) return true;
      const hay = `${lg.description || lg.message || ''} ${lg.source || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [auditLogs, auditSearch, auditLevel]);

  const renderDelta = (pct?: number) => {
    const val = Number(pct ?? 0);
    if (!Number.isFinite(val) || val === 0) {
      return <span className="font-mono text-[11px] text-[#6c7486]">0% vs prev</span>;
    }
    const up = val > 0;
    return (
      <span
        className={`inline-flex items-center gap-0.5 font-mono text-[11px] ${
          up ? 'text-emerald-400' : 'text-amber-300'
        }`}
      >
        {up ? (
          <ArrowUpRight className="h-3 w-3" />
        ) : (
          <ArrowDownRight className="h-3 w-3" />
        )}
        {up ? '+' : ''}
        {Math.round(val)}%
      </span>
    );
  };

  return (
    <div className="space-y-4 animate-panel-in">
      {/* Period Selector Header */}
      <GlassPanel className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Network Moderation Analytics & Staff Rollback Audit
          </h2>
          <p className="text-xs text-[#6c7486]">
            Full unlocked self-hosted telemetry across sanctions, resolution velocity, geo security, and emergency staff rollbacks
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center rounded-full border border-white/[0.08] bg-white/[0.025] p-0.5">
            {(['7d', '30d', '90d', 'all'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`rounded-full px-3 py-1 font-mono text-xs uppercase cursor-pointer ${
                  period === p
                    ? 'bg-white/[0.12] text-white font-semibold'
                    : 'text-[#6c7486] hover:text-white'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <PillButton
            variant="ghost"
            size="sm"
            onClick={loadAll}
            icon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />}
          >
            Refresh
          </PillButton>
        </div>
      </GlassPanel>

      {/* Top Overview KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <GlassPanel className="p-4">
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>Tracked Players</span>
            {renderDelta(overview?.playerChange)}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
            {Number(overview?.totalPlayers ?? 0).toLocaleString()}
          </div>
        </GlassPanel>

        <GlassPanel className="p-4">
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>Total Reports & Tickets</span>
            {renderDelta(overview?.ticketChange)}
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-white tabular-nums">
            {Number(overview?.totalTickets ?? 0).toLocaleString()}
          </div>
        </GlassPanel>

        <GlassPanel className="p-4">
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>Open Queue Load</span>
            <StatusPill tone="amber">Live</StatusPill>
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-amber-300 tabular-nums">
            {Number(overview?.activeTickets ?? 0).toLocaleString()}
          </div>
        </GlassPanel>

        <GlassPanel className="p-4">
          <div className="flex items-center justify-between text-xs text-[#a1a8b8]">
            <span>Active Staff Roster</span>
            <StatusPill tone="indigo">Unlocked</StatusPill>
          </div>
          <div className="mt-1.5 font-mono text-2xl font-bold text-indigo-300 tabular-nums">
            {Number(overview?.totalStaff ?? staffRows.length).toLocaleString()}
          </div>
        </GlassPanel>
      </div>

      {/* Daily Velocity Bar Chart + Resolution Time */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1fr] gap-4">
        <GlassPanel className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-indigo-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                Daily Enforcement & Report Volume
              </h3>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-[#a1a8b8]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-red-400" />
                Sanctions
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-indigo-400" />
                Tickets
              </span>
            </div>
          </div>

          {dailySeries.length === 0 ? (
            <p className="py-10 text-center text-xs text-[#6c7486]">
              Daily volume bars populate automatically as reports and punishments are recorded.
            </p>
          ) : (
            <div className="grid grid-cols-7 sm:grid-cols-14 gap-2 items-end h-36 pt-4">
              {dailySeries.map((d) => {
                const pPct = Math.round((d.punishments / maxDaily) * 100);
                const tPct = Math.round((d.tickets / maxDaily) * 100);
                return (
                  <div
                    key={d.date}
                    className="flex flex-col items-center gap-1.5 h-full justify-end group"
                    title={`${d.date}: ${d.punishments} sanction(s), ${d.tickets} ticket(s)`}
                  >
                    <div className="w-full flex flex-col justify-end gap-0.5 h-28 rounded-lg bg-white/[0.025] p-1 overflow-hidden">
                      {d.tickets > 0 && (
                        <div
                          className="w-full rounded-sm bg-indigo-400/85 transition-all"
                          style={{ height: `${Math.max(8, tPct)}%` }}
                        />
                      )}
                      {d.punishments > 0 && (
                        <div
                          className="w-full rounded-sm bg-red-400/85 transition-all"
                          style={{ height: `${Math.max(8, pPct)}%` }}
                        />
                      )}
                    </div>
                    <span className="font-mono text-[9px] text-[#6c7486] group-hover:text-white">
                      {d.date.slice(5)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>

        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-emerald-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              Avg Resolution Time by Category
            </h3>
          </div>
          {avgResByCat.length === 0 ? (
            <p className="py-8 text-xs text-[#6c7486]">
              Resolution turnaround times appear once tickets are resolved.
            </p>
          ) : (
            <div className="space-y-2">
              {avgResByCat.map((item) => (
                <div
                  key={item.category}
                  className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.025] px-3 py-2 text-xs"
                >
                  <span className="font-mono uppercase text-[#d6dbe6]">
                    {item.category}
                  </span>
                  <StatusPill
                    tone={item.avgHours <= 2 ? 'emerald' : item.avgHours <= 12 ? 'indigo' : 'amber'}
                  >
                    {item.avgHours}h avg
                  </StatusPill>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Breakdown Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Punishments by Type */}
        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-red-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              Sanctions by Type ({period})
            </h3>
          </div>
          {byType.length === 0 ? (
            <p className="py-6 text-xs text-[#6c7486]">No sanctions in this window.</p>
          ) : (
            <div className="space-y-2">
              {byType.slice(0, 8).map((item) => {
                const cnt = Number(item.count || 0);
                const pct = Math.round((cnt / maxType) * 100);
                return (
                  <div key={item.type} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#d6dbe6] truncate">{item.type}</span>
                      <span className="font-mono text-white">{cnt}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-red-500 to-amber-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>

        {/* Tickets by Category */}
        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-indigo-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              Reports & Tickets by Category
            </h3>
          </div>
          {byCategory.length === 0 ? (
            <p className="py-6 text-xs text-[#6c7486]">No tickets in this window.</p>
          ) : (
            <div className="space-y-2">
              {byCategory.map((item) => {
                const cnt = Number(item.count || 0);
                const pct = Math.round((cnt / maxCat) * 100);
                return (
                  <div key={item.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#d6dbe6] uppercase font-mono">
                        {item.category}
                      </span>
                      <span className="font-mono text-white">{cnt}</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-blue-400"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>

        {/* Connection Security & Geo Telemetry */}
        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-emerald-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                Geo & Proxy Telemetry
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <StatusPill tone="crimson">
                <ShieldAlert className="h-3 w-3" />
                <span>{playerStats?.suspiciousActivity?.proxyCount ?? 0} VPN</span>
              </StatusPill>
            </div>
          </div>

          {byCountry.length === 0 ? (
            <p className="py-6 text-xs text-[#6c7486]">
              Geo-IP country counts appear as players connect.
            </p>
          ) : (
            <div className="space-y-1.5">
              {byCountry.slice(0, 7).map((c) => (
                <div
                  key={c.country}
                  className="flex items-center justify-between rounded-xl bg-white/[0.025] px-3 py-1.5 text-xs"
                >
                  <span className="text-[#d6dbe6]">{c.country}</span>
                  <span className="font-mono text-white">{c.count}</span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Staff Enforcement Output (Clickable Drilldown + Rollback!) + Searchable Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                Staff Leaderboard & Rollback Drilldown
              </h3>
            </div>
            <span className="text-[11px] text-[#6c7486]">
              Click staff member to inspect or rollback
            </span>
          </div>
          {staffRows.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No staff metrics yet"
              description="Moderator enforcement totals populate automatically."
            />
          ) : (
            <div className="space-y-2">
              {staffRows.map((s: any) => (
                <button
                  key={s.username}
                  type="button"
                  onClick={() => openStaffDrilldown(s.username)}
                  className="w-full flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.025] px-3.5 py-2.5 text-xs hover:bg-white/[0.06] hover:border-indigo-400/35 transition-all cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="font-semibold text-white">{s.username}</span>
                    <StatusPill tone="neutral">{s.role}</StatusPill>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px]">
                    <span className="text-red-300">{s.punishments} sanctions</span>
                    <span className="text-indigo-300">{s.ticketReplies} replies</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </GlassPanel>

        <GlassPanel className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-indigo-400" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
                System & Staff Audit Log
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <select
                value={auditLevel}
                onChange={(e) => setAuditLevel(e.target.value as any)}
                className="rounded-full glass-input px-2.5 py-1 text-[11px] bg-[#12161f]"
              >
                <option value="all">All Levels</option>
                <option value="info">Info</option>
                <option value="warn">Warn</option>
                <option value="error">Error</option>
              </select>
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-[#6c7486]" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter audit…"
                  className="w-36 rounded-full glass-input pl-7 pr-2.5 py-1 text-[11px]"
                />
              </div>
            </div>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <EmptyState
              icon={<Activity className="h-5 w-5" />}
              title="No matching audit log entries"
              description="Role changes, settings updates, rollbacks, and ticket actions are recorded here."
            />
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {filteredAuditLogs.map((lg: any, idx) => (
                <div
                  key={lg.id || idx}
                  className="flex items-start justify-between gap-3 rounded-xl bg-white/[0.025] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-[#f4f5f7]">{lg.description || lg.message}</div>
                    <div className="font-mono text-[10px] text-[#6c7486]">
                      {lg.source || 'system'} · {String(lg.level || 'info').toUpperCase()}
                    </div>
                  </div>
                  <span className="font-mono text-[10px] text-[#6c7486] shrink-0">
                    {formatTimestamp(lg.createdAt || lg.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Staff Drilldown & Emergency Rollback Modal */}
      <Modal
        open={Boolean(drillStaff)}
        onClose={() => {
          setDrillStaff(null);
          setStaffDetail(null);
        }}
        title={`Staff Audit & Rollback · ${drillStaff || ''}`}
        subtitle="Inspect moderator output or execute emergency sanction rollbacks"
        maxWidth="max-w-3xl"
      >
        {detailLoading ? (
          <div className="py-12 text-center text-xs text-[#6c7486]">
            Loading moderator enforcement ledger…
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Emergency Rollback Controls */}
            <div className="rounded-2xl border border-red-500/25 bg-red-500/[0.07] p-4 space-y-3">
              <div className="flex items-center gap-2 text-red-200 font-semibold">
                <AlertTriangle className="h-4 w-4 text-red-400" />
                <span>Emergency Staff Sanction Rollback</span>
              </div>
              <input
                type="text"
                value={rollbackReason}
                onChange={(e) => setRollbackReason(e.target.value)}
                placeholder="Audit reason for rollback (e.g. Compromised account / erroneous wave)…"
                className="w-full rounded-xl glass-input px-3 py-2 text-xs"
              />
              <div className="flex flex-wrap items-center gap-2">
                <PillButton
                  variant="amber"
                  size="xs"
                  loading={rollbackBusy}
                  icon={<RotateCcw className="h-3 w-3" />}
                  onClick={() => handleRollbackStaffWindow(24)}
                >
                  Rollback Last 24h
                </PillButton>
                <PillButton
                  variant="amber"
                  size="xs"
                  loading={rollbackBusy}
                  icon={<RotateCcw className="h-3 w-3" />}
                  onClick={() => handleRollbackStaffWindow(24 * 7)}
                >
                  Rollback Last 7d
                </PillButton>
                <PillButton
                  variant="danger"
                  size="xs"
                  loading={rollbackBusy}
                  icon={<RotateCcw className="h-3 w-3" />}
                  onClick={() => handleRollbackStaffWindow(undefined)}
                >
                  Rollback All Active Sanctions by {drillStaff}
                </PillButton>
              </div>
            </div>

            {/* Recent Punishments Issued by This Staff Member */}
            <div className="space-y-2">
              <div className="font-semibold uppercase tracking-wider text-[#a1a8b8] text-[11px]">
                Issued Sanctions ({Array.isArray(staffDetail?.punishments) ? staffDetail.punishments.length : 0})
              </div>
              {!Array.isArray(staffDetail?.punishments) ||
              staffDetail.punishments.length === 0 ? (
                <div className="rounded-xl bg-white/[0.025] p-4 text-[#6c7486]">
                  No punishments issued by {drillStaff} in this window.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                  {staffDetail.punishments.map((p: any) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-white">
                            {p.playerUsername || p.playerUuid}
                          </span>
                          <StatusPill tone={p.pardoned ? 'neutral' : 'crimson'}>
                            {p.type}
                          </StatusPill>
                          <span className="font-mono text-[10px] text-[#6c7486]">
                            #{p.id}
                          </span>
                        </div>
                        <div className="truncate text-[#a1a8b8] mt-0.5">
                          {p.reason || 'No reason'} · {formatTimestamp(p.issuedAt)}
                        </div>
                      </div>
                      {!p.pardoned && (
                        <PillButton
                          variant="ghost"
                          size="xs"
                          loading={rollbackBusy}
                          icon={<RotateCcw className="h-3 w-3" />}
                          onClick={() => handleRollbackSingle(p.id)}
                        >
                          Rollback
                        </PillButton>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
