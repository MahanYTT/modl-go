import { useCallback, useEffect, useMemo, useState } from 'react';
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
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import { formatTimestamp } from '../lib/format';
import {
  GlassSelect,
  SegmentedControl,
  SmoothAreaChart,
} from '../components/ui/Controls';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  Modal,
  StatusPill,
} from '../components/ui/Primitives';

export function AnalyticsPage() {
  const { toast, refreshLiveKpis, user } = useWorkstation();
  const canRollback = !!user?.isSuperAdmin || user?.permissions.includes('admin.audit.rollback');
  const [period, setPeriod] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [overview, setOverview] = useState<any | null>(null);
  const [punStats, setPunStats] = useState<any | null>(null);
  const [tktStats, setTktStats] = useState<any | null>(null);
  const [playerStats, setPlayerStats] = useState<any | null>(null);
  const [staffPerf, setStaffPerf] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const [auditSearch, setAuditSearch] = useState('');
  const [auditLevel, setAuditLevel] = useState<'all' | 'info' | 'warn' | 'error' | 'panel' | 'moderation'>('all');

  const [drillStaff, setDrillStaff] = useState<string | null>(null);
  const [staffDetail, setStaffDetail] = useState<any | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rollbackReason, setRollbackReason] = useState('');
  const [confirmUndo, setConfirmUndo] = useState<{id?: string; hours?: number} | null>(null);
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
        title: `Rolled back sanction #${punishmentId}`,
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

  // Build padded 14-day chronological timeline so SmoothAreaChart always draws a crisp multi-day curve
  const dailySeries = useMemo(() => {
    const map = new Map<string, { label: string; punishments: number; tickets: number }>();
    const daysCount = period === '7d' ? 7 : 14;
    for (let i = daysCount - 1; i >= 0; i--) {
      const iso = new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10);
      map.set(iso, { label: iso.slice(5), punishments: 0, tickets: 0 });
    }
    const pDays = Array.isArray(punStats?.dailyPunishments)
      ? punStats.dailyPunishments
      : [];
    const tDays = Array.isArray(tktStats?.dailyTickets)
      ? tktStats.dailyTickets
      : [];
    for (const d of pDays) {
      if (!d?.date) continue;
      const cur = map.get(d.date) || {
        label: String(d.date).slice(5),
        punishments: 0,
        tickets: 0,
      };
      cur.punishments = Number(d.count || 0);
      map.set(d.date, cur);
    }
    for (const d of tDays) {
      if (!d?.date) continue;
      const cur = map.get(d.date) || {
        label: String(d.date).slice(5),
        punishments: 0,
        tickets: 0,
      };
      cur.tickets = Number(d.count || 0);
      map.set(d.date, cur);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, v]) => v);
  }, [punStats, tktStats, period]);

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
      return <span className="font-mono text-[11px] text-[#8993a8]">0%</span>;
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
      {/* Compact Period Toolbar (no redundant inner header box!) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-[#98a0b3]">
          Network telemetry across sanctions, resolution velocity, geo sessions, and emergency staff rollbacks
        </p>
        <div className="flex items-center gap-2">
          <SegmentedControl
            size="xs"
            value={period}
            onChange={setPeriod}
            items={[
              { value: '7d', label: '7D' },
              { value: '30d', label: '30D' },
              { value: '90d', label: '90D' },
              { value: 'all', label: 'ALL' },
            ]}
          />
          <button
            type="button"
            onClick={loadAll}
            title="Refresh analytics"
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg glass-control text-[#98a0b3] hover:text-white cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Candel 1px Hairline KPI Matrix */}
      <div className="grid grid-cols-2 lg:grid-cols-4 hairline-matrix rounded-2xl overflow-hidden border border-white/[0.07]">
        <div className="hairline-cell p-4">
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>Tracked Players</span>
            {renderDelta(overview?.playerChange)}
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {Number(overview?.totalPlayers ?? 0).toLocaleString()}
          </div>
        </div>

        <div className="hairline-cell p-4">
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>Total Reports & Tickets</span>
            {renderDelta(overview?.ticketChange)}
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {Number(overview?.totalTickets ?? 0).toLocaleString()}
          </div>
        </div>

        <div className="hairline-cell p-4">
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>Open Queue Load</span>
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {Number(overview?.activeTickets ?? 0).toLocaleString()}
          </div>
        </div>

        <div className="hairline-cell p-4">
          <div className="flex items-center justify-between text-xs text-[#98a0b3]">
            <span>Staff Roster</span>
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
          </div>
          <div className="mt-2 font-mono text-[26px] leading-none font-semibold text-[#f4f5f7] tabular-nums">
            {Number(overview?.totalStaff ?? staffRows.length).toLocaleString()}
          </div>
        </div>
      </div>

      {/* Smooth Daily Spline Chart + Resolution Turnaround */}
      <div className="grid grid-cols-1 lg:grid-cols-[1.7fr_1fr] gap-4">
        <GlassPanel className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-indigo-400" />
              <h3 className="text-[13.5px] font-semibold text-[#f4f5f7]">
                Daily Enforcement & Report Volume
              </h3>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#8993a8]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#6366f1]" />
                Tickets
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#ef4444]" />
                Sanctions
              </span>
            </div>
          </div>

          <SmoothAreaChart
            height={188}
            data={dailySeries}
            series={[
              { key: 'tickets', label: 'Tickets', color: '#6366f1' },
              { key: 'punishments', label: 'Sanctions', color: '#ef4444' },
            ]}
          />
        </GlassPanel>

        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-emerald-400" />
            <h3 className="text-[13.5px] font-semibold text-[#f4f5f7]">
              Avg Resolution Time
            </h3>
          </div>
          {avgResByCat.length === 0 ? (
            <p className="py-10 text-xs text-[#8993a8]">
              Turnaround times populate automatically once reports or tickets are resolved.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {avgResByCat.map((item) => (
                <div
                  key={item.category}
                  className="flex items-center justify-between py-2.5 text-xs"
                >
                  <span className="font-mono uppercase text-[#c8ceda]">
                    {item.category}
                  </span>
                  <StatusPill
                    tone={
                      item.avgHours <= 2
                        ? 'emerald'
                        : item.avgHours <= 12
                          ? 'indigo'
                          : 'amber'
                    }
                  >
                    {item.avgHours}h avg
                  </StatusPill>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Breakdown Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <GlassPanel className="p-5 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#98a0b3]">
            Sanctions by Type ({period})
          </h3>
          {byType.length === 0 ? (
            <p className="py-6 text-xs text-[#8993a8]">No sanctions in this window.</p>
          ) : (
            <div className="space-y-2.5">
              {byType.slice(0, 8).map((item) => {
                const cnt = Number(item.count || 0);
                const pct = Math.round((cnt / maxType) * 100);
                return (
                  <div key={item.type} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#e6e9ef] truncate">{item.type}</span>
                      <span className="font-mono text-[#98a0b3] tabular-nums">{cnt}</span>
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-red-400/85"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>

        <GlassPanel className="p-5 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#98a0b3]">
            Reports by Category
          </h3>
          {byCategory.length === 0 ? (
            <p className="py-6 text-xs text-[#8993a8]">No tickets in this window.</p>
          ) : (
            <div className="space-y-2.5">
              {byCategory.map((item) => {
                const cnt = Number(item.count || 0);
                const pct = Math.round((cnt / maxCat) * 100);
                return (
                  <div key={item.category} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#e6e9ef] uppercase font-mono">
                        {item.category}
                      </span>
                      <span className="font-mono text-[#98a0b3] tabular-nums">{cnt}</span>
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.05] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-indigo-400/85"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </GlassPanel>

        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Globe className="h-3.5 w-3.5 text-emerald-400" />
              <h3 className="text-xs font-semibold uppercase tracking-[0.06em] text-[#98a0b3]">
                Geo & Proxy Telemetry
              </h3>
            </div>
            <span className="font-mono text-[11px] text-[#98a0b3]">
              {playerStats?.suspiciousActivity?.proxyCount ?? 0} VPN
            </span>
          </div>

          {byCountry.length === 0 ? (
            <p className="py-6 text-xs text-[#8993a8]">
              Country session distribution populates as players connect.
            </p>
          ) : (
            <div className="divide-y divide-white/[0.045]">
              {byCountry.slice(0, 7).map((c) => (
                <div
                  key={c.country}
                  className="flex items-center justify-between py-1.5 text-xs"
                >
                  <span className="text-[#e6e9ef]">{c.country}</span>
                  <span className="font-mono text-[#98a0b3] tabular-nums">{c.count}</span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>
      </div>

      {/* Staff Rollback Leaderboard + Searchable Audit Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Trophy className="h-4 w-4 text-amber-400" />
              <h3 className="text-[13.5px] font-semibold text-[#f4f5f7]">
                Staff Output & Rollback Audit
              </h3>
            </div>
            <span className="text-[11px] text-[#8993a8]">
              Click staff to inspect or rollback
            </span>
          </div>

          {staffRows.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No staff metrics yet"
              description="Moderator enforcement totals populate automatically."
            />
          ) : (
            <div className="divide-y divide-white/[0.05]">
              {staffRows.map((s: any) => (
                <button
                  key={s.username}
                  type="button"
                  onClick={() => openStaffDrilldown(s.username)}
                  className="w-full flex items-center justify-between py-2.5 px-2 -mx-2 rounded-lg text-xs hover:bg-white/[0.035] transition-colors cursor-pointer text-left"
                >
                  <div className="flex items-center gap-2.5">
                    <McAvatar username={s.username} size={24} />
                    <span className="font-medium text-[#f4f5f7]">{s.username}</span>
                    <StatusPill tone="neutral">{s.role}</StatusPill>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                    <span className="text-[#c8ceda]">{s.punishments} sanctions</span>
                    <span className="text-[#8993a8]">{s.ticketReplies} replies</span>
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
              <h3 className="text-[13.5px] font-semibold text-[#f4f5f7]">
                System & Staff Audit Log
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <GlassSelect
                size="xs"
                value={auditLevel}
                onChange={(v) => setAuditLevel(v as any)}
                menuMinWidth={128}
                options={[
                  { value: 'all', label: 'All Levels' },
                  { value: 'panel', label: 'Panel' },
                  { value: 'moderation', label: 'Moderation' },
                  { value: 'info', label: 'Info' },
                  { value: 'warn', label: 'Warn' },
                  { value: 'error', label: 'Error' },
                ]}
              />
              <div className="relative">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3 w-3 text-[#8993a8]" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter audit…"
                  className="h-7 w-36 rounded-lg glass-input pl-7 pr-2.5 text-[11.5px]"
                />
              </div>
            </div>
          </div>

          {filteredAuditLogs.length === 0 ? (
            <EmptyState
              icon={<Activity className="h-5 w-5" />}
              title="No matching audit entries"
              description="Role changes, settings updates, rollbacks, and moderation events appear here."
            />
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.045] pr-1">
              {filteredAuditLogs.map((lg: any, idx) => (
                <div
                  key={lg.id || idx}
                  className="flex flex-col sm:flex-row sm:items-start justify-between gap-1 sm:gap-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-[#e6e9ef] [overflow-wrap:anywhere]">{lg.description || lg.message}</div>
                    <div className="font-mono text-[10.5px] text-[#8993a8]">
                      {lg.source || 'system'} · {String(lg.level || 'info').toUpperCase()}
                    </div>
                  </div>
                  <span className="font-mono text-[10.5px] text-[#8993a8] shrink-0 tabular-nums">
                    {formatTimestamp(lg.createdAt || lg.timestamp || lg.date)}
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
          <div className="py-12 text-center text-xs text-[#8993a8]">
            Loading moderator enforcement ledger…
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {canRollback && <div className="rounded-r-xl border-l-2 border-l-red-400 bg-red-500/[0.07] p-4 space-y-3">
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
                  onClick={() => setConfirmUndo({hours: 24})}
                >
                  Rollback Last 24h
                </PillButton>
                <PillButton
                  variant="amber"
                  size="xs"
                  loading={rollbackBusy}
                  icon={<RotateCcw className="h-3 w-3" />}
                  onClick={() => setConfirmUndo({hours: 168})}
                >
                  Rollback Last 7d
                </PillButton>
                <PillButton
                  variant="danger"
                  size="xs"
                  loading={rollbackBusy}
                  icon={<RotateCcw className="h-3 w-3" />}
                  onClick={() => setConfirmUndo({})}
                >
                  Roll back all sanctions
                </PillButton>
              </div>
            </div>}

            <div className="space-y-2">
              <div className="font-semibold uppercase tracking-[0.06em] text-[#8993a8] text-[11px]">
                Issued Sanctions (
                {Array.isArray(staffDetail?.punishments)
                  ? staffDetail.punishments.length
                  : 0}
                )
              </div>
              {!Array.isArray(staffDetail?.punishments) ||
              staffDetail.punishments.length === 0 ? (
                <div className="rounded-xl glass-well p-4 text-[#8993a8]">
                  No sanctions issued by {drillStaff} in this window.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05] max-h-72 overflow-y-auto pr-1">
                  {staffDetail.punishments.map((p: any) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-white">
                            {p.playerName || p.playerUuid}
                          </span>
                          <StatusPill tone={p.rolledBack ? 'neutral' : 'crimson'}>
                            {p.type}{p.rolledBack ? ' · Rolled back' : ''}
                          </StatusPill>
                          <span className="font-mono text-[10.5px] text-[#8993a8]">
                            #{p.id}
                          </span>
                        </div>
                        <div className="truncate text-[#98a0b3] mt-0.5">
                          {p.reason || 'No reason'} · {formatTimestamp(p.issued)}
                        </div>
                      </div>
                      {canRollback && !p.rolledBack && (
                        <PillButton
                          variant="ghost"
                          size="xs"
                          loading={rollbackBusy}
                          icon={<RotateCcw className="h-3 w-3" />}
                          onClick={() => setConfirmUndo({id: p.id})}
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
      <Modal open={!!confirmUndo} onClose={() => setConfirmUndo(null)} title="Confirm rollback">
        <p className="text-sm leading-6 text-slate-300">
          {confirmUndo?.id ? 'Roll back sanction #' + confirmUndo.id : 'Roll back all sanctions issued by ' + drillStaff +
            (confirmUndo?.hours ? ' in the last ' + confirmUndo.hours + ' hours' : ' across all dates')}?
          {' '}This updates Minecraft and removes the affected offenses from escalation history.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <PillButton variant="ghost" onClick={() => setConfirmUndo(null)}>Cancel</PillButton>
          <PillButton variant="danger" onClick={() => {
            if (confirmUndo?.id) void handleRollbackSingle(confirmUndo.id);
            else void handleRollbackStaffWindow(confirmUndo?.hours);
            setConfirmUndo(null);
          }}>Confirm rollback</PillButton>
        </div>
      </Modal>
    </div>
  );
}
