import { useOverlay } from '../lib/overlay';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bot,
  Gavel,
  Inbox,
  LayoutDashboard,
  MessageSquareWarning,
  Search,
  Settings,
  ShieldAlert,
  Terminal,
  User,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import type { SpotlightItem } from '../lib/types';
import { Kbd, McAvatar, StatusPill } from './ui/Primitives';

interface ActionOption {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  badge?: string;
  icon: React.ReactNode;
  onSelect: () => void;
}

export function CommandPalette() {
  const { paletteOpen, setPaletteOpen, openInspector } = useWorkstation();
  const [query, setQuery] = useState('');
  const [remoteItems, setRemoteItems] = useState<SpotlightItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (paletteOpen) {
      setQuery('');
      setRemoteItems([]);
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [paletteOpen]);

  useEffect(() => {
    if (!paletteOpen) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteItems([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiFetch<{ items?: SpotlightItem[] }>(
          `/v1/panel/dashboard/spotlight?q=${encodeURIComponent(trimmed)}`,
        );
        if (!cancelled) {
          setRemoteItems(Array.isArray(res?.items) ? res.items : []);
        }
      } catch {
        if (!cancelled) setRemoteItems([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 110);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [paletteOpen, query]);

  const close = () => setPaletteOpen(false);

  // Grouped contiguously so group headings never duplicate
  const staticActions = useMemo<ActionOption[]>(
    () => [
      {
        id: 'triage-chat',
        group: 'Moderation Triage',
        title: 'Triage Open Chat Reports',
        subtitle: 'Chat reports queue with AI Verdict analysis',
        badge: 'CHAT',
        icon: <MessageSquareWarning className="h-4 w-4 text-indigo-400" />,
        onSelect: () => {
          close();
          navigate('/tickets?bucket=chat');
        },
      },
      {
        id: 'triage-game',
        group: 'Moderation Triage',
        title: 'Triage Open Game Reports',
        subtitle: 'Combat, movement & gameplay reports queue',
        badge: 'GAME',
        icon: <ShieldAlert className="h-4 w-4 text-amber-400" />,
        onSelect: () => {
          close();
          navigate('/tickets?bucket=player');
        },
      },
      {
        id: 'nav-players',
        group: 'Quick Actions',
        title: 'Inspect or Punish Player…',
        subtitle: 'Search Java usernames, Bedrock .Names, UUIDs, and IPs',
        icon: <User className="h-4 w-4 text-emerald-400" />,
        onSelect: () => {
          close();
          navigate('/players');
        },
      },
      {
        id: 'nav-logs',
        group: 'Quick Actions',
        title: 'Search Live Chat & Command Terminal',
        subtitle: 'Regex stream search with ±20 surrounding message context',
        icon: <Terminal className="h-4 w-4 text-blue-400" />,
        onSelect: () => {
          close();
          navigate('/logs');
        },
      },
      {
        id: 'nav-dashboard',
        group: 'Navigation',
        title: 'Command Center',
        subtitle: 'Live network KPIs, velocity curve, and online players',
        icon: <LayoutDashboard className="h-4 w-4 text-[#98a0b3]" />,
        onSelect: () => {
          close();
          navigate('/');
        },
      },
      {
        id: 'nav-punishments',
        group: 'Navigation',
        title: 'Sanctions Ledger',
        subtitle: 'Active bans, mutes, countdowns, CSV export & bulk revocations',
        icon: <Gavel className="h-4 w-4 text-[#98a0b3]" />,
        onSelect: () => {
          close();
          navigate('/punishments');
        },
      },
      {
        id: 'settings-ai',
        group: 'Configuration',
        title: 'AI Moderation & Provider Keys',
        subtitle: 'Gemini or OpenAI-compatible model & rule mapping',
        icon: <Bot className="h-4 w-4 text-indigo-400" />,
        onSelect: () => {
          close();
          navigate('/settings?tab=ai');
        },
      },
      {
        id: 'settings-punishments',
        group: 'Configuration',
        title: 'Punishment Matrix & /punish Chest GUI',
        subtitle: '18 OrbitalSMP types, 3×3 severity durations & slot preview',
        icon: <Settings className="h-4 w-4 text-[#98a0b3]" />,
        onSelect: () => {
          close();
          navigate('/settings?tab=punishments');
        },
      },
    ],
    [navigate],
  );

  const combinedOptions = useMemo<ActionOption[]>(() => {
    const q = query.trim().toLowerCase();
    const players: ActionOption[] = [];
    const tickets: ActionOption[] = [];
    const punishments: ActionOption[] = [];

    for (const item of remoteItems) {
      if (item.kind === 'player') {
        const uuid = item.uuid || item.id;
        players.push({
          id: `player-${item.id}`,
          group: 'Players',
          title: item.title,
          subtitle: item.subtitle,
          badge: item.badge,
          icon: <McAvatar uuid={uuid} username={item.title} size={22} />,
          onSelect: () => {
            close();
            openInspector(uuid, 'overview');
          },
        });
      } else if (item.kind === 'ticket') {
        tickets.push({
          id: `ticket-${item.id}`,
          group: 'Reports & Tickets',
          title: `#${item.id} · ${item.title}`,
          subtitle: item.subtitle,
          badge: item.badge,
          icon: <Inbox className="h-4 w-4 text-amber-400" />,
          onSelect: () => {
            close();
            navigate(`/tickets?id=${encodeURIComponent(item.id)}`);
          },
        });
      } else {
        punishments.push({
          id: `pun-${item.id}`,
          group: 'Sanctions',
          title: item.title,
          subtitle: item.subtitle,
          badge: item.badge,
          icon: <Gavel className="h-4 w-4 text-red-400" />,
          onSelect: () => {
            close();
            if (item.uuid) {
              openInspector(item.uuid, 'history');
            } else {
              navigate(`/punishments?search=${encodeURIComponent(item.id)}`);
            }
          },
        });
      }
    }

    const filteredStatic = q
      ? staticActions.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.subtitle.toLowerCase().includes(q) ||
            a.group.toLowerCase().includes(q),
        )
      : staticActions;

    return [...players, ...tickets, ...punishments, ...filteredStatic];
  }, [remoteItems, staticActions, query, navigate, openInspector]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [combinedOptions.length]);

  useEffect(() => {
    if (!paletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          combinedOptions.length > 0 ? (prev + 1) % combinedOptions.length : 0,
        );
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) =>
          combinedOptions.length > 0
            ? (prev - 1 + combinedOptions.length) % combinedOptions.length
            : 0,
        );
      } else if (e.key === 'Enter' && combinedOptions[selectedIndex]) {
        e.preventDefault();
        combinedOptions[selectedIndex].onSelect();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, combinedOptions, selectedIndex]);

  const layer = useOverlay<HTMLDivElement>(paletteOpen, close);
  useEffect(() => {
    if (paletteOpen) layer.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});
  }, [paletteOpen, selectedIndex]);
  if (!paletteOpen) return null;

  return (
    <div ref={layer} tabIndex={-1} data-overlay="75" role="dialog" aria-label="Search Orbital Control" aria-modal="true" className="fixed inset-0 z-[75] flex items-start justify-center pt-[12vh] px-4">
      <div
        className="fixed inset-0 bg-black/68 backdrop-blur-[3px]"
        onClick={close}
      />
      <div className="relative z-10 w-full max-w-[560px] glass-surface-elevated rounded-2xl overflow-hidden animate-panel-in">
        {/* Search Bar */}
        <div className="flex items-center gap-3 border-b border-white/[0.075] px-4 py-3">
          <Search className="h-4 w-4 text-indigo-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search players, #ticket IDs, sanctions, or jump to view…"
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-white placeholder-[#636b7d] focus:outline-none"
          />
          {loading && (
            <span className="font-mono text-[10.5px] text-indigo-300">searching…</span>
          )}
          <Kbd>ESC</Kbd>
        </div>

        {/* Contiguous Results List (zero unintended borders) */}
        <div className="max-h-[54vh] overflow-y-auto p-1.5 space-y-0.5">
          {combinedOptions.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#8993a8]">
              No matching players, tickets, sanctions, or commands for &ldquo;{query}&rdquo;
            </div>
          ) : (
            combinedOptions.map((opt, idx) => {
              const active = idx === selectedIndex;
              const prevGroup = idx > 0 ? combinedOptions[idx - 1].group : null;
              return (
                <React.Fragment key={opt.id}>
                  {opt.group !== prevGroup && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#8993a8]">
                      {opt.group}
                    </div>
                  )}
                  <button
                    type="button"
                    aria-selected={active} onMouseMove={() => setSelectedIndex(idx)}
                    onClick={opt.onSelect}
                    className={`w-full flex items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-100 cursor-pointer ${
                      active
                        ? 'bg-white/[0.075] text-white'
                        : 'text-[#c8ceda] hover:bg-white/[0.035]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="shrink-0">{opt.icon}</div>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-[#f4f5f7]">
                          {opt.title}
                        </div>
                        <div className="truncate text-[11.5px] text-[#8993a8]">
                          {opt.subtitle}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {opt.badge && (
                        <StatusPill
                          tone={
                            opt.badge.toLowerCase() === 'online'
                              ? 'emerald'
                              : opt.badge.toLowerCase() === 'open'
                                ? 'amber'
                                : 'neutral'
                          }
                        >
                          {opt.badge}
                        </StatusPill>
                      )}
                      {active && <ArrowRight className="h-3.5 w-3.5 text-indigo-300" />}
                    </div>
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="flex items-center justify-between border-t border-white/[0.07] bg-white/[0.015] px-4 py-2 text-[11px] text-[#8993a8]">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> select
            </span>
          </div>
          <span className="font-mono text-[10px] tracking-wider uppercase">
            Orbital Control
          </span>
        </div>
      </div>
    </div>
  );
}
