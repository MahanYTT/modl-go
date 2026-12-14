import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Command,
  ExternalLink,
  Gavel,
  Inbox,
  LayoutDashboard,
  LogOut,
  Search,
  Settings,
  Shield,
  Terminal,
  Users,
} from 'lucide-react';
import { useWorkstation } from '../lib/context';
import { McAvatar, Kbd, StatusPill } from './ui/Primitives';
import { PillButton } from './ui/PillButton';
import { CommandPalette } from './CommandPalette';
import { PlayerInspectorDrawer } from './PlayerInspectorDrawer';

export function AppShell() {
  const {
    user,
    publicSettings,
    liveKpis,
    wsConnected,
    setPaletteOpen,
    openInspector,
    logout,
  } = useWorkstation();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('modl.rail.collapsed') === '1';
    } catch {
      return false;
    }
  });
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    try {
      localStorage.setItem('modl.rail.collapsed', collapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [collapsed]);

  const openReports = (liveKpis as any)?.openTicketsTotal ?? liveKpis?.totalOpenReports ?? (((liveKpis as any)?.openChatReports ?? 0) + ((liveKpis as any)?.openGameReports ?? 0));
  const onlinePlayers = liveKpis?.onlinePlayers ?? 0;
  const serverName = publicSettings?.serverDisplayName || 'OrbitalSMP';

  const navItems = [
    {
      to: '/',
      label: 'Command Center',
      shortLabel: 'Overview',
      icon: LayoutDashboard,
      end: true,
    },
    {
      to: '/tickets',
      label: 'Tickets & Triage',
      shortLabel: 'Triage',
      icon: Inbox,
      badge: openReports > 0 ? openReports : undefined,
      badgeTone: 'amber' as const,
    },
    {
      to: '/players',
      label: 'Players Directory',
      shortLabel: 'Players',
      icon: Users,
      badge: onlinePlayers > 0 ? onlinePlayers : undefined,
      badgeTone: 'emerald' as const,
    },
    {
      to: '/punishments',
      label: 'Punishments Ledger',
      shortLabel: 'Ledger',
      icon: Gavel,
    },
    {
      to: '/logs',
      label: 'Live Terminal',
      shortLabel: 'Logs',
      icon: Terminal,
    },
    {
      to: '/analytics',
      label: 'Analytics & Audit',
      shortLabel: 'Analytics',
      icon: BarChart3,
    },
    {
      to: '/settings',
      label: 'Settings Suite',
      shortLabel: 'Settings',
      icon: Settings,
    },
  ];

  const pageTitle = (() => {
    const p = location.pathname;
    if (p === '/') return 'Command Center';
    if (p.startsWith('/tickets')) return 'Tickets & Reports Triage';
    if (p.startsWith('/players')) return 'Players Directory';
    if (p.startsWith('/punishments')) return 'Punishments Ledger';
    if (p.startsWith('/logs')) return 'Live Chat & Command Terminal';
    if (p.startsWith('/analytics')) return 'Analytics & Audit Timeline';
    if (p.startsWith('/settings')) return 'Workstation Settings';
    return serverName;
  })();

  return (
    <div className="workstation-mesh flex h-screen w-screen overflow-hidden text-[#f4f5f7]">
      {/* Floating Translucent Sidebar Rail (Liner Desktop Ergonomics) */}
      <aside
        className={`hidden md:flex flex-col shrink-0 m-3 mr-0 rounded-2xl glass-rail transition-[width] duration-200 ease-out ${
          collapsed ? 'w-[68px]' : 'w-[236px]'
        }`}
      >
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-2.5 px-3.5 py-3.5 border-b border-white/[0.07]">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 min-w-0 text-left group cursor-pointer"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500/25 to-blue-600/20 border border-indigo-400/30 text-indigo-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]">
              {publicSettings?.panelIconUrl ? (
                <img
                  src={publicSettings.panelIconUrl}
                  alt={serverName}
                  className="h-6 w-6 rounded-md object-cover"
                />
              ) : (
                <Shield className="h-4 w-4 text-indigo-300" />
              )}
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold tracking-tight text-white">
                  {serverName}
                </div>
                <div className="flex items-center gap-1.5 text-[10px] font-mono text-[#6c7486]">
                  <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  <span>MODL WORKSTATION</span>
                </div>
              </div>
            )}
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-full p-1 text-[#6c7486] hover:bg-white/[0.06] hover:text-white transition-colors cursor-pointer"
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Cmd+K Spotlight Trigger */}
        <div className="px-2.5 pt-3 pb-1.5">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className={`w-full flex items-center ${
              collapsed ? 'justify-center px-0' : 'justify-between px-3'
            } h-9 rounded-xl border border-white/[0.08] bg-white/[0.03] hover:bg-white/[0.06] hover:border-white/[0.14] text-xs text-[#a1a8b8] transition-all cursor-pointer`}
            title="Command Palette (Cmd+K / Ctrl+K)"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 text-[#6c7486] shrink-0" />
              {!collapsed && <span>Search or jump…</span>}
            </span>
            {!collapsed && (
              <span className="flex items-center gap-0.5">
                <Kbd>⌘K</Kbd>
              </span>
            )}
          </button>
        </div>

        {/* Primary Navigation */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-2 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  `group relative flex items-center ${
                    collapsed ? 'justify-center px-0' : 'justify-between px-3'
                  } h-9 rounded-xl text-[13px] font-medium transition-all ${
                    isActive
                      ? 'bg-white/[0.075] text-white border border-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,0.09)]'
                      : 'text-[#a1a8b8] border border-transparent hover:bg-white/[0.035] hover:text-[#f4f5f7]'
                  }`
                }
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-4 w-4 shrink-0 opacity-85 group-hover:opacity-100" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && item.badge !== undefined && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      item.badgeTone === 'amber'
                        ? 'bg-amber-500/15 text-amber-300 border border-amber-500/25'
                        : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/25'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
                {collapsed && item.badge !== undefined && (
                  <span
                    className={`absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${
                      item.badgeTone === 'amber' ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                  />
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Bottom Public Portal Link + Staff Identity Card */}
        <div className="border-t border-white/[0.07] p-2.5 space-y-2">
          {!collapsed && (
            <button
              type="button"
              onClick={() => navigate('/portal')}
              className="w-full flex items-center justify-between rounded-xl px-3 py-1.5 text-[11px] text-[#6c7486] hover:text-[#a1a8b8] hover:bg-white/[0.03] transition-colors cursor-pointer"
            >
              <span>Public Appeal & Rules Portal</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
          <div
            className={`flex items-center ${
              collapsed ? 'justify-center' : 'justify-between gap-2.5'
            } rounded-xl border border-white/[0.07] bg-white/[0.025] p-2`}
          >
            <button
              type="button"
              onClick={() => {
                if (user?.minecraftUuid) {
                  openInspector(user.minecraftUuid, 'overview');
                } else {
                  navigate('/settings?tab=account');
                }
              }}
              className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
              title={
                user?.minecraftUsername
                  ? `Linked MC: ${user.minecraftUsername}`
                  : user?.email
              }
            >
              <McAvatar
                uuid={user?.minecraftUuid}
                username={user?.minecraftUsername || user?.username}
                size={30}
              />
              {!collapsed && (
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-[#f4f5f7]">
                    {user?.minecraftUsername || user?.username || 'Staff'}
                  </div>
                  <div className="truncate text-[10px] text-[#6c7486]">
                    {user?.role || 'Moderator'}
                  </div>
                </div>
              )}
            </button>
            {!collapsed && (
              <button
                type="button"
                onClick={logout}
                title="Sign out"
                className="rounded-full p-1.5 text-[#6c7486] hover:bg-red-500/15 hover:text-red-300 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Top Floating Status Bar */}
        <header className="flex items-center justify-between gap-3 px-4 md:px-6 pt-3 pb-2.5 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <h1 className="truncate text-base md:text-lg font-semibold tracking-tight text-white">
              {pageTitle}
            </h1>
          </div>

          {/* Top Status Pill: Live Server Connection + Online Players + Open Reports + Staff */}
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2 rounded-full glass-surface px-3 py-1">
              <StatusPill
                tone={wsConnected ? 'emerald' : 'amber'}
                dot
                pulse={wsConnected}
                className="border-0 bg-transparent px-1 py-0"
              >
                <span className="font-mono text-[11px]">
                  {wsConnected ? 'LIVE WS' : 'SYNC'}
                </span>
              </StatusPill>

              <span className="h-3.5 w-px bg-white/[0.09]" />

              <button
                type="button"
                onClick={() => navigate('/players?online=true')}
                className="flex items-center gap-1.5 text-[11px] text-[#a1a8b8] hover:text-white transition-colors cursor-pointer"
                title="Online Minecraft Players"
              >
                <Activity className="h-3 w-3 text-emerald-400" />
                <span className="font-mono font-semibold text-white tabular-nums">
                  {onlinePlayers}
                </span>
                <span className="hidden lg:inline">online</span>
              </button>

              <span className="h-3.5 w-px bg-white/[0.09]" />

              <button
                type="button"
                onClick={() => navigate('/tickets')}
                className="flex items-center gap-1.5 text-[11px] text-[#a1a8b8] hover:text-white transition-colors cursor-pointer"
                title="Open Reports & Tickets"
              >
                <Inbox
                  className={`h-3 w-3 ${
                    openReports > 0 ? 'text-amber-400' : 'text-[#6c7486]'
                  }`}
                />
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    openReports > 0 ? 'text-amber-300' : 'text-white'
                  }`}
                >
                  {openReports}
                </span>
                <span className="hidden lg:inline">open</span>
              </button>
            </div>

            <PillButton
              variant="ghost"
              size="sm"
              onClick={() => setPaletteOpen(true)}
              icon={<Command className="h-3.5 w-3.5 text-indigo-400" />}
            >
              <span className="hidden sm:inline">Spotlight</span>
              <Kbd className="ml-0.5">⌘K</Kbd>
            </PillButton>
          </div>
        </header>

        {/* Mobile Bottom Tab Bar */}
        <main className="flex-1 overflow-y-auto px-4 md:px-6 pb-20 md:pb-6">
          <Outlet />
        </main>

        <nav className="flex md:hidden fixed bottom-0 inset-x-0 z-40 items-center justify-around border-t border-white/[0.09] bg-[#0c0f14]/90 backdrop-blur-xl py-2 px-2">
          {navItems.slice(0, 6).map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl text-[10px] ${
                    isActive ? 'text-white font-semibold' : 'text-[#6c7486]'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span>{item.shortLabel}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      {/* Global Overlays */}
      <CommandPalette />
      <PlayerInspectorDrawer />
    </div>
  );
}
