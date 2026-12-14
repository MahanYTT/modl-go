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
    }, 120);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [paletteOpen, query]);

  const close = () => setPaletteOpen(false);

  const staticActions = useMemo<ActionOption[]>(
    () => [
      {
        id: 'nav-dashboard',
        group: 'Quick Navigation',
        title: 'Open Command Center Dashboard',
        subtitle: 'Live KPIs, 24h/7d/30d activity chart, online players',
        icon: <LayoutDashboard className="h-4 w-4 text-indigo-400" />,
        onSelect: () => {
          close();
          navigate('/');
        },
      },
      {
        id: 'triage-chat',
        group: 'Moderation Triage',
        title: 'Triage Open Chat Reports',
        subtitle: 'Filter inbox to in-game Chat Reports with AI Verdict Cards',
        badge: 'CHAT',
        icon: <MessageSquareWarning className="h-4 w-4 text-amber-400" />,
        onSelect: () => {
          close();
          navigate('/tickets?bucket=chat');
        },
      },
      {
        id: 'triage-game',
        group: 'Moderation Triage',
        title: 'Triage Open Game Reports',
        subtitle: 'Filter inbox to Cheating, Exploits & Gameplay Reports',
        badge: 'GAME',
        icon: <ShieldAlert className="h-4 w-4 text-red-400" />,
        onSelect: () => {
          close();
          navigate('/tickets?bucket=player');
        },
      },
      {
        id: 'nav-players',
        group: 'Quick Actions',
        title: 'Punish or Inspect Player…',
        subtitle: 'Search Java names, Bedrock .Names, UUIDs, and IP addresses',
        icon: <User className="h-4 w-4 text-emerald-400" />,
        onSelect: () => {
          close();
          navigate('/players');
        },
      },
      {
        id: 'nav-logs',
        group: 'Quick Actions',
        title: 'Search Live Chat & Command Logs',
        subtitle: 'Monospace terminal with regex search & 20-message context',
        icon: <Terminal className="h-4 w-4 text-blue-400" />,
        onSelect: () => {
          close();
          navigate('/logs');
        },
      },
      {
        id: 'nav-punishments',
        group: 'Quick Navigation',
        title: 'Open Punishments Ledger',
        subtitle: 'Active bans, mutes, kicks, countdowns & 1-click revocations',
        icon: <Gavel className="h-4 w-4 text-red-400" />,
        onSelect: () => {
          close();
          navigate('/punishments');
        },
      },
      {
        id: 'settings-ai',
        group: 'Settings',
        title: 'Configure AI Moderation & API Keys',
        subtitle: 'Google Gemini or OpenAI-compatible provider + live test',
        icon: <Bot className="h-4 w-4 text-indigo-400" />,
        onSelect: () => {
          close();
          navigate('/settings?tab=ai');
        },
      },
      {
        id: 'settings-punishments',
        group: 'Settings',
        title: 'Edit Punishment Types & /punish GUI Matrix',
        subtitle: '18 OrbitalSMP types, 3×3 severity durations & in-game preview',
        icon: <Settings className="h-4 w-4 text-[#a1a8b8]" />,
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
    const mappedRemote: ActionOption[] = remoteItems.map((item) => {
      if (item.kind === 'player') {
        const uuid = item.uuid || item.id;
        return {
          id: `player-${item.id}`,
          group: 'Players',
          title: item.title,
          subtitle: item.subtitle,
          badge: item.badge,
          icon: <McAvatar uuid={uuid} username={item.title} size={24} />,
          onSelect: () => {
            close();
            openInspector(uuid, 'overview');
          },
        };
      }
      if (item.kind === 'ticket') {
        return {
          id: `ticket-${item.id}`,
          group: 'Tickets & Reports',
          title: `#${item.id} · ${item.title}`,
          subtitle: item.subtitle,
          badge: item.badge,
          icon: <Inbox className="h-4 w-4 text-amber-400" />,
          onSelect: () => {
            close();
            navigate(`/tickets?id=${encodeURIComponent(item.id)}`);
          },
        };
      }
      return {
        id: `pun-${item.id}`,
        group: 'Punishments',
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
      };
    });

    const filteredStatic = q
      ? staticActions.filter(
          (a) =>
            a.title.toLowerCase().includes(q) ||
            a.subtitle.toLowerCase().includes(q) ||
            a.group.toLowerCase().includes(q),
        )
      : staticActions;

    return [...mappedRemote, ...filteredStatic];
  }, [remoteItems, staticActions, query, navigate, openInspector]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [combinedOptions.length]);

  useEffect(() => {
    if (!paletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowDown') {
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

  if (!paletteOpen) return null;

  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] px-4">
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-sm"
        onClick={close}
      />
      <div className="relative z-10 w-full max-w-xl glass-surface-elevated rounded-2xl overflow-hidden animate-panel-in">
        {/* Search Input */}
        <div className="flex items-center gap-3 border-b border-white/[0.08] px-4 py-3.5">
          <Search className="h-4 w-4 text-indigo-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search players (name / UUID), tickets (#ID), punishments, or actions…"
            className="flex-1 bg-transparent text-sm text-white placeholder-[#6c7486] focus:outline-none"
          />
          {loading && (
            <span className="font-mono text-[10px] text-indigo-300">searching…</span>
          )}
          <Kbd>ESC</Kbd>
        </div>

        {/* Results */}
        <div className="max-h-[58vh] overflow-y-auto p-2 space-y-1">
          {combinedOptions.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#6c7486]">
              No matching players, tickets, punishments, or commands for &ldquo;{query}&rdquo;
            </div>
          ) : (
            combinedOptions.map((opt, idx) => {
              const active = idx === selectedIndex;
              const prevGroup = idx > 0 ? combinedOptions[idx - 1].group : null;
              return (
                <React.Fragment key={opt.id}>
                  {opt.group !== prevGroup && (
                    <div className="px-3 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#6c7486]">
                      {opt.group}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={opt.onSelect}
                    className={`w-full flex items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-indigo-500/16 border border-indigo-400/30 text-white'
                        : 'border border-transparent text-[#d6dbe6] hover:bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="shrink-0">{opt.icon}</div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-white">
                          {opt.title}
                        </div>
                        <div className="truncate text-[11px] text-[#6c7486]">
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
                                : 'indigo'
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
        <div className="flex items-center justify-between border-t border-white/[0.07] bg-white/[0.015] px-4 py-2 text-[11px] text-[#6c7486]">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>↑</Kbd>
              <Kbd>↓</Kbd> navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>↵</Kbd> open
            </span>
          </div>
          <span className="font-mono text-[10px]">OrbitalSMP Spotlight</span>
        </div>
      </div>
    </div>
  );
}
