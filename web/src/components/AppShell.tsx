import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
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
import { McAvatar, Kbd } from './ui/Primitives';
import { CommandPalette } from './CommandPalette';
import { PlayerInspectorDrawer } from './PlayerInspectorDrawer';

export function AppShell() {
  const {
    user,
    publicSettings,
    liveKpis,
    wsConnected, presence, inspector,
    setPaletteOpen,
    openInspector,
    logout,
  } = useWorkstation();
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('orbital.rail.collapsed') === '1';
    } catch {
      return false;
    }
  });
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    try {
      localStorage.setItem('orbital.rail.collapsed', collapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [collapsed]);

  const openReports =
    (liveKpis as any)?.openTicketsTotal ??
    liveKpis?.totalOpenReports ??
    ((liveKpis as any)?.openChatReports ?? 0) +
      ((liveKpis as any)?.openGameReports ?? 0);
  const age = presence?.lastSync ? Math.max(0, Math.floor((presence.now - presence.lastSync) / 1000)) : null;
  const fresh = age !== null && age <= 180;
  const onlinePlayers = fresh ? presence!.online : 0;
  const heartbeat = age === null ? 'No sync' : age < 60 ? age + 's ago' : age < 3600 ? Math.floor(age/60)+'m ago' : Math.floor(age/3600)+'h ago';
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
      dotColor: 'bg-amber-400',
    },
    {
      to: '/players',
      label: 'Players',
      shortLabel: 'Players',
      icon: Users,
      badge: onlinePlayers > 0 ? onlinePlayers : undefined,
      dotColor: 'bg-emerald-400',
    },
    {
      to: '/punishments',
      label: 'Sanctions Ledger',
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
      label: 'Settings',
      shortLabel: 'Settings',
      icon: Settings,
    },
  ];

  const pageTitle = (() => {
    const p = location.pathname;
    if (p === '/') return 'Command Center';
    if (p.startsWith('/tickets')) return 'Reports & Triage';
    if (p.startsWith('/players')) return 'Players Directory';
    if (p.startsWith('/punishments')) return 'Sanctions Ledger';
    if (p.startsWith('/logs')) return 'Live Terminal';
    if (p.startsWith('/analytics')) return 'Analytics & Audit';
    if (p.startsWith('/settings')) return 'Settings';
    return serverName;
  })();

  return (
    <div className="workstation-mesh flex h-dvh w-screen overflow-hidden text-[#ededf0]">
      {/* Liner Borderless Matte Sidebar Rail (sits directly on #090b10 canvas with zero outer box clutter) */}
      <aside
        className={`hidden md:flex flex-col shrink-0 border-r border-white/[0.06] bg-[#090b10]/65 transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          collapsed ? 'w-[60px]' : 'w-[216px]'
        }`}
      >
        {/* Brand Header */}
        <div className="flex h-14 items-center justify-between gap-2 px-3.5 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-500/18 ring-1 ring-indigo-400/30 text-indigo-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
              {publicSettings?.panelIconUrl ? (
                <img
                  src={publicSettings.panelIconUrl}
                  alt={serverName}
                  className="h-5 w-5 rounded object-cover"
                />
              ) : (
                <img src="/orbit.svg" alt="" className="size-full p-0.5" />
              )}
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="truncate text-[13px] font-semibold tracking-tight text-[#f4f5f7]">
                  {serverName}
                </div>
                <div className="truncate font-mono text-[9.5px] tracking-wider text-[#8993a8]">
                  ORBITAL CONTROL
                </div>
              </div>
            )}
          </button>

          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rounded-md p-1 text-[#8993a8] hover:bg-white/[0.05] hover:text-white transition-colors cursor-pointer"
          >
            {collapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Single Spotlight Trigger (no duplicate button in top header!) */}
        <div className="px-2.5 pb-2">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className={`w-full flex items-center ${
              collapsed ? 'justify-center px-0' : 'justify-between px-2.5'
            } h-8 rounded-lg glass-control text-xs text-[#8e96a8] hover:text-[#f4f5f7] cursor-pointer`}
            title="Spotlight Search (Cmd+K / Ctrl+K)"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="h-3.5 w-3.5 text-[#8993a8] shrink-0" />
              {!collapsed && <span>Search…</span>}
            </span>
            {!collapsed && <Kbd>⌘K</Kbd>}
          </button>
        </div>

        {/* Primary Navigation — Zero borders on inactive rows */}
        <nav className="flex-1 overflow-y-auto px-2.5 py-1 space-y-0.5">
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
                    collapsed ? 'justify-center px-0' : 'justify-between px-2.5'
                  } h-8 rounded-lg text-[13px] font-medium transition-colors duration-150 ${
                    isActive
                      ? 'bg-white/[0.075] text-[#f4f5f7] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]'
                      : 'text-[#8e96a8] hover:bg-white/[0.035] hover:text-[#e6e9ef]'
                  }`
                }
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="h-[15px] w-[15px] shrink-0 opacity-80 group-hover:opacity-100" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>

                {!collapsed && item.badge !== undefined && (
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#98a0b3] tabular-nums">
                    <span className={`h-1.5 w-1.5 rounded-full ${item.dotColor}`} />
                    <span>{item.badge}</span>
                  </span>
                )}
                {collapsed && item.badge !== undefined && (
                  <span
                    className={`absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full ${item.dotColor}`}
                  />
                )}
              </NavLink>
            );
          })}
        </nav>

        {/* Footer: Public Portal + Staff Profile */}
        <div className="border-t border-white/[0.06] p-2.5 space-y-1.5">
          {!collapsed && (
            <button
              type="button"
              onClick={() => navigate('/portal')}
              className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[11.5px] text-[#8993a8] hover:text-[#c8ceda] hover:bg-white/[0.03] transition-colors cursor-pointer"
            >
              <span>Appeals & Rules Portal</span>
              <ExternalLink className="h-3 w-3" />
            </button>
          )}
          <div
            className={`flex items-center ${
              collapsed ? 'justify-center' : 'justify-between gap-2'
            } rounded-lg px-2 py-1.5 hover:bg-white/[0.03] transition-colors`}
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
                size={26}
              />
              {!collapsed && (
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-[#f4f5f7]">
                    {user?.minecraftUsername || user?.username || 'Staff'}
                  </div>
                  <div className="truncate text-[10.5px] text-[#8993a8]">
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
                className="rounded-md p-1 text-[#8993a8] hover:bg-red-500/12 hover:text-red-300 transition-colors cursor-pointer"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Main Content Stage */}
      <div className="flex flex-1 flex-col min-w-0 overflow-hidden">
        {/* Compact 48px Top Bar */}
        <header className="flex h-14 items-center justify-between gap-3 border-b border-white/[0.06] px-4 md:px-6 shrink-0">
          <h1 className="truncate text-[15px] sm:text-[17px] font-semibold tracking-tight text-[#f4f5f7]">
            {pageTitle}
          </h1>

          {/* Quiet Live Telemetry Capsule */}
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2.5 rounded-full border border-white/[0.07] bg-white/[0.025] px-3 py-1 text-[11.5px]">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-[#98a0b3]">
                <span className="relative flex h-1.5 w-1.5">
                  {wsConnected && (
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  )}
                  <span
                    className={`relative inline-flex h-1.5 w-1.5 rounded-full ${
                      wsConnected ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                </span>
                <span>{wsConnected ? 'Live' : presence ? 'Polling' : 'Offline'}</span>
              </span>

              <span className="h-3 w-px bg-white/[0.08]" />

              <button
                type="button"
                onClick={() => navigate('/players?online=true')}
                className="inline-flex items-center gap-1 text-[#98a0b3] hover:text-white transition-colors cursor-pointer"
                title={`Last Minecraft sync · ${heartbeat}`}
              >
                <span className="font-mono font-semibold text-[#f4f5f7] tabular-nums">
                  {fresh ? onlinePlayers : ''}
                </span>
                <span className="text-[#98a0b3]">{fresh ? 'online' : 'MC'}</span>
                <span className={fresh ? 'hidden sm:inline text-emerald-300' : 'text-amber-300'}>{fresh ? '· MC ' : ''}{heartbeat}</span>
              </button>

              <span className="hidden sm:block h-3 w-px bg-white/[0.08]" />

              <button
                type="button"
                onClick={() => navigate('/tickets')}
                className="hidden sm:inline-flex items-center gap-1 text-[#98a0b3] hover:text-white transition-colors cursor-pointer"
                title="Open Reports & Tickets"
              >
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    openReports > 0 ? 'text-amber-300' : 'text-[#f4f5f7]'
                  }`}
                >
                  {openReports}
                </span>
                <span className="text-[#8993a8]">open</span>
              </button>
            </div>

            {/* Mobile-only Spotlight trigger */}
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="md:hidden rounded-lg glass-control p-1.5 text-[#98a0b3] hover:text-white cursor-pointer"
              aria-label="Open Spotlight"
            >
              <Command className="h-4 w-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-3 sm:px-5 lg:px-7 py-4 pb-20 md:pb-5">
          <Outlet />
        </main>

        {/* Mobile Bottom Tab Bar */}
        <nav className="flex md:hidden fixed bottom-0 inset-x-0 z-40 items-center justify-around border-t border-white/[0.08] bg-[#090b10]/92 backdrop-blur-xl py-2 px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex flex-col items-center gap-0.5 min-w-0 flex-1 py-1 rounded-lg text-[9px] ${
                    isActive ? 'text-white font-semibold' : 'text-[#8993a8]'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span className="max-w-full truncate">{item.shortLabel}</span>
              </NavLink>
            );
          })}
        </nav>
      </div>

      {/* Global Overlays */}
      <CommandPalette />
      <PlayerInspectorDrawer key={inspector.uuid} />
    </div>
  );
}
