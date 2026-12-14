import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Globe,
  RefreshCw,
  ShieldAlert,
  Trophy,
  Users,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { formatTimestamp } from '../lib/format';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  StatusPill,
} from '../components/ui/Primitives';

export function AnalyticsPage() {
  const [period, setPeriod] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [punStats, setPunStats] = useState<any | null>(null);
  const [tktStats, setTktStats] = useState<any | null>(null);
  const [playerStats, setPlayerStats] = useState<any | null>(null);
  const [staffPerf, setStaffPerf] = useState<any[]>([]);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const loadAll = useCallback(async () => {
    setLoading(true);
    await Promise.all([
      apiFetch<any>(`/v1/panel/analytics/punishments?period=${period}`)
        .then(setPunStats)
        .catch(() => {}),
      apiFetch<any>(`/v1/panel/analytics/tickets?period=${period}`)
        .then(setTktStats)
        .catch(() => {}),
      apiFetch<any>(`/v1/panel/analytics/player-activity?period=${period}`)
        .then(setPlayerStats)
        .catch(() => {}),
      apiFetch<any>('/v1/panel/audit/staff-performance')
        .then((r) => setStaffPerf(Array.isArray(r?.staff) ? r.staff : Array.isArray(r) ? r : []))
        .catch(() => {}),
      apiFetch<any>('/v1/panel/logs?limit=80')
        .then((r) => setAuditLogs(Array.isArray(r?.logs) ? r.logs : []))
        .catch(() => {}),
    ]);
    setLoading(false);
  }, [period]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const byType: Array<{ type: string; count: number }> = Array.isArray(
    punStats?.byType,
  )
    ? punStats.byType
    : [];
  const byStaff: Array<{ staff: string; count: number }> = Array.isArray(
    punStats?.byStaff,
  )
    ? punStats.byStaff.map((s: any) => ({
        staff: s.username || s.staff || s.name || 'Staff',
        count: Number(s.count ?? 0),
      }))
    : [];
  const byCategory: Array<{ category: string; count: number }> = Array.isArray(
    tktStats?.byCategory,
  )
    ? tktStats.byCategory
    : [];
  const byCountry: Array<{ country: string; count: number }> = Array.isArray(
    playerStats?.loginsByCountry,
  )
    ? playerStats.loginsByCountry
    : [];

  const maxType = Math.max(1, ...byType.map((x) => Number(x.count || 0)));
  const maxCat = Math.max(1, ...byCategory.map((x) => Number(x.count || 0)));

  return (
    <div className="space-y-4 animate-panel-in">
      {/* Period Selector Header */}
      <GlassPanel className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Network Moderation Analytics & Audit Ledger
          </h2>
          <p className="text-xs text-[#6c7486]">
            Full unlocked self-hosted telemetry across punishments, ticket resolution, geo logins, and staff audit events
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

      {/* Staff Enforcement Output + Audit Trail */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              Staff Enforcement Breakdown
            </h3>
          </div>
          {byStaff.length === 0 && staffPerf.length === 0 ? (
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No staff metrics yet"
              description="Moderator enforcement totals populate automatically."
            />
          ) : (
            <div className="space-y-2">
              {(byStaff.length > 0
                ? byStaff
                : staffPerf.map((s: any) => ({
                    staff: s.username || s.name || s.email,
                    count: s.totalPunishments ?? 0,
                  }))
              ).map((s) => (
                <div
                  key={s.staff}
                  className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-2 text-xs"
                >
                  <span className="font-semibold text-white">{s.staff}</span>
                  <span className="font-mono text-indigo-300">
                    {s.count} punishment(s)
                  </span>
                </div>
              ))}
            </div>
          )}
        </GlassPanel>

        <GlassPanel className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-indigo-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-white">
              System & Staff Audit Log
            </h3>
          </div>
          {auditLogs.length === 0 ? (
            <EmptyState
              icon={<Activity className="h-5 w-5" />}
              title="No audit log entries"
              description="Role changes, settings updates, and ticket actions are recorded here."
            />
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1">
              {auditLogs.map((lg: any, idx) => (
                <div
                  key={lg.id || idx}
                  className="flex items-start justify-between gap-3 rounded-xl bg-white/[0.025] px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="text-[#f4f5f7]">{lg.description || lg.message}</div>
                    <div className="font-mono text-[10px] text-[#6c7486]">
                      {lg.source || 'system'}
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
    </div>
  );
}
