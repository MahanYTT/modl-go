import React, { useCallback, useEffect, useState } from 'react';
import {
  Code2,
  Gavel,
  Pause,
  Play,
  RefreshCw,
  Search,
  Terminal,
  User,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import { formatTerminalClock, formatTimestamp } from '../lib/format';
import type { TerminalLogEntry } from '../lib/types';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  GlassPanel,
  McAvatar,
  Modal,
  StatusPill,
} from '../components/ui/Primitives';

export function LogsTerminalPage() {
  const { openInspector, realtimeTick, toast } = useWorkstation();

  const [kind, setKind] = useState<'all' | 'chat' | 'command' | 'audit'>('all');
  const [query, setQuery] = useState('');
  const [useRegex, setUseRegex] = useState(false);
  const [playerFilter, setPlayerFilter] = useState('');
  const [serverFilter, setServerFilter] = useState('all');
  const [timeRange, setTimeRange] = useState<'1h' | '6h' | '24h' | '7d' | 'all'>('all');
  const [liveTail, setLiveTail] = useState(true);

  const [entries, setEntries] = useState<TerminalLogEntry[]>([]);
  const [servers, setServers] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [regexError, setRegexError] = useState<string | null>(null);

  // Selected entry for 20-message surrounding context & quick-punish
  const [selectedEntry, setSelectedEntry] = useState<TerminalLogEntry | null>(null);
  const [contextLines, setContextLines] = useState<TerminalLogEntry[]>([]);
  const [contextLoading, setContextLoading] = useState(false);

  const loadStream = useCallback(async () => {
    setLoading(true);
    setRegexError(null);
    try {
      const qs = new URLSearchParams();
      qs.set('kind', kind);
      if (query.trim()) qs.set('q', query.trim());
      if (useRegex) qs.set('regex', 'true');
      if (playerFilter.trim()) qs.set('player', playerFilter.trim());
      if (serverFilter !== 'all') qs.set('server', serverFilter);
      if (timeRange !== 'all') {
        const now = Date.now();
        const msMap: Record<string, number> = {
          '1h': 3_600_000,
          '6h': 21_600_000,
          '24h': 86_400_000,
          '7d': 7 * 86_400_000,
        };
        qs.set('from', String(now - (msMap[timeRange] || 86_400_000)));
      }
      qs.set('limit', '350');

      const res = await apiFetch<{
        entries: TerminalLogEntry[];
        servers: string[];
      }>(`/v1/panel/logs/stream?${qs.toString()}`);

      setEntries(Array.isArray(res?.entries) ? res.entries : []);
      if (Array.isArray(res?.servers)) {
        setServers(res.servers);
      }
    } catch (err: any) {
      if (useRegex) {
        setRegexError(err?.message || 'Invalid regular expression');
      } else {
        toast({
          title: 'Failed to query terminal logs',
          description: err?.message,
          tone: 'error',
        });
      }
    } finally {
      setLoading(false);
    }
  }, [kind, query, useRegex, playerFilter, serverFilter, timeRange, toast]);

  useEffect(() => {
    const t = window.setTimeout(() => loadStream(), 110);
    return () => window.clearTimeout(t);
  }, [loadStream, realtimeTick]);

  useEffect(() => {
    if (!liveTail) return;
    const id = window.setInterval(() => {
      loadStream();
    }, 8000);
    return () => window.clearInterval(id);
  }, [liveTail, loadStream]);

  const openContext = async (entry: TerminalLogEntry) => {
    setSelectedEntry(entry);
    if (entry.kind === 'audit') {
      setContextLines([entry]);
      return;
    }
    setContextLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('kind', entry.kind);
      qs.set('id', entry.id);
      qs.set('timestamp', String(entry.timestamp));
      if (entry.serverName) qs.set('server', entry.serverName);
      qs.set('window', '20');

      const res = await apiFetch<{ entries: TerminalLogEntry[] }>(
        `/v1/panel/logs/context?${qs.toString()}`,
      );
      setContextLines(Array.isArray(res?.entries) ? res.entries : [entry]);
    } catch {
      setContextLines([entry]);
    } finally {
      setContextLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-88px)] gap-3 animate-panel-in">
      {/* Terminal Filter & Regex Header */}
      <GlassPanel className="p-4 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Stream Type Pills */}
          <div className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.025] p-0.5">
            {[
              { id: 'all' as const, label: 'Unified Stream' },
              { id: 'chat' as const, label: 'Chat' },
              { id: 'command' as const, label: '/Commands' },
              { id: 'audit' as const, label: 'System / Audit' },
            ].map((k) => (
              <button
                key={k.id}
                type="button"
                onClick={() => setKind(k.id)}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                  kind === k.id
                    ? 'bg-white/[0.11] text-white'
                    : 'text-[#6c7486] hover:text-white'
                }`}
              >
                {k.label}
              </button>
            ))}
          </div>

          {/* Live Tail + Refresh */}
          <div className="flex items-center gap-2">
            <PillButton
              variant={liveTail ? 'success' : 'ghost'}
              size="xs"
              icon={
                liveTail ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )
              }
              onClick={() => setLiveTail((v) => !v)}
            >
              {liveTail ? 'Live Tail ON' : 'Paused'}
            </PillButton>
            <PillButton
              variant="ghost"
              size="xs"
              onClick={loadStream}
              icon={<RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />}
            >
              Sync
            </PillButton>
          </div>
        </div>

        {/* Search + Regex Toggle + Player + Server + Time Window */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="md:col-span-5 relative flex items-center">
            <Search className="absolute left-3.5 h-3.5 w-3.5 text-[#6c7486]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                useRegex
                  ? 'Regex pattern, e.g. (discord\\.gg|killaura|dupe)…'
                  : 'Search chat messages, /commands, keywords…'
              }
              className="w-full rounded-full glass-input pl-9 pr-20 py-1.5 font-mono text-xs"
            />
            <button
              type="button"
              onClick={() => setUseRegex((v) => !v)}
              title="Toggle Regular Expression matching"
              className={`absolute right-1.5 inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold transition-all cursor-pointer ${
                useRegex
                  ? 'bg-indigo-500 text-white shadow'
                  : 'bg-white/[0.06] text-[#a1a8b8] hover:text-white'
              }`}
            >
              <Code2 className="h-3 w-3" />
              <span>.*</span>
            </button>
          </div>

          <div className="md:col-span-3 relative flex items-center">
            <User className="absolute left-3.5 h-3.5 w-3.5 text-[#6c7486]" />
            <input
              type="text"
              value={playerFilter}
              onChange={(e) => setPlayerFilter(e.target.value)}
              placeholder="Filter player or UUID…"
              className="w-full rounded-full glass-input pl-9 pr-3 py-1.5 font-mono text-xs"
            />
          </div>

          <div className="md:col-span-2">
            <select
              value={serverFilter}
              onChange={(e) => setServerFilter(e.target.value)}
              className="w-full rounded-full glass-input px-3 py-1.5 font-mono text-xs bg-[#12161f]"
            >
              <option value="all">All Servers</option>
              {servers.map((sv) => (
                <option key={sv} value={sv}>
                  {sv}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <select
              value={timeRange}
              onChange={(e) => setTimeRange(e.target.value as any)}
              className="w-full rounded-full glass-input px-3 py-1.5 font-mono text-xs bg-[#12161f]"
            >
              <option value="1h">Last 1h</option>
              <option value="6h">Last 6h</option>
              <option value="24h">Last 24h</option>
              <option value="7d">Last 7d</option>
              <option value="all">All Time</option>
            </select>
          </div>
        </div>

        {regexError && (
          <div className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-1.5 font-mono text-[11px] text-red-300">
            {regexError}
          </div>
        )}
      </GlassPanel>

      {/* Monospace Dark Terminal Viewport */}
      <div className="flex-1 rounded-2xl border border-white/[0.09] bg-[#080b0f] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-hidden flex flex-col min-h-0">
        <div className="flex items-center justify-between border-b border-white/[0.07] bg-white/[0.02] px-4 py-2 font-mono text-[11px] text-[#6c7486]">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            <span>orbital-terminal://logs/{kind}</span>
          </div>
          <span>
            {entries.length} lines · click any line for ±20 context & quick-punish
          </span>
        </div>

        <div className="flex-1 overflow-y-auto p-3 font-mono text-xs space-y-0.5">
          {loading && entries.length === 0 ? (
            <div className="py-16 text-center text-[#6c7486]">
              Streaming server logs…
            </div>
          ) : entries.length === 0 ? (
            <EmptyState
              icon={<Terminal className="h-5 w-5" />}
              title="No terminal entries match query"
              description="In-game chat messages, /commands, and system logs submitted by modl-plugin-lite stream here."
            />
          ) : (
            entries.map((entry) => (
              <div
                key={`${entry.kind}-${entry.id}`}
                onClick={() => openContext(entry)}
                className="group flex items-start gap-2.5 rounded-lg px-2.5 py-1 hover:bg-white/[0.05] transition-colors cursor-pointer"
              >
                <span className="text-[#596174] shrink-0 select-none">
                  {formatTerminalClock(entry.timestamp)}
                </span>

                <span
                  className={`shrink-0 rounded px-1.5 py-0.2 text-[10px] font-semibold uppercase ${
                    entry.kind === 'command'
                      ? 'bg-amber-500/15 text-amber-300'
                      : entry.kind === 'audit'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-indigo-500/15 text-indigo-300'
                  }`}
                >
                  {entry.kind === 'command'
                    ? 'CMD'
                    : entry.kind === 'audit'
                      ? 'SYS'
                      : 'CHAT'}
                </span>

                {entry.serverName && (
                  <span className="text-[#6c7486] shrink-0">[{entry.serverName}]</span>
                )}

                <span className="font-semibold text-[#d6dbe6] shrink-0">
                  {entry.username || 'System'}:
                </span>

                <span
                  className={`break-all flex-1 ${
                    entry.kind === 'command' ? 'text-amber-100' : 'text-[#f4f5f7]'
                  }`}
                >
                  {entry.content}
                </span>

                <div
                  className="hidden group-hover:flex items-center gap-1.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => openContext(entry)}
                    className="rounded bg-white/[0.08] px-1.5 py-0.5 text-[10px] text-indigo-300 hover:bg-indigo-500/30 cursor-pointer"
                  >
                    ±20 Context
                  </button>
                  {entry.uuid && (
                    <button
                      type="button"
                      onClick={() =>
                        openInspector(entry.uuid!, 'punish', {
                          prefillReason: `Log evidence (${formatTerminalClock(entry.timestamp)}): "${entry.content.slice(0, 80)}"`,
                        })
                      }
                      className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] text-red-300 hover:bg-red-500/40 cursor-pointer"
                    >
                      Punish
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* ±20 Message Surrounding Context + Quick-Punish Modal */}
      <Modal
        open={Boolean(selectedEntry)}
        onClose={() => setSelectedEntry(null)}
        title="20-Message Surrounding Context & Quick Triage"
        subtitle={
          selectedEntry
            ? `${selectedEntry.username} on [${selectedEntry.serverName || 'server'}] · ${formatTimestamp(selectedEntry.timestamp)}`
            : undefined
        }
        maxWidth="max-w-3xl"
        footer={
          selectedEntry && (
            <div className="flex w-full items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {selectedEntry.uuid && (
                  <McAvatar
                    uuid={selectedEntry.uuid}
                    username={selectedEntry.username}
                    size={26}
                  />
                )}
                <span className="font-mono text-xs text-[#a1a8b8]">
                  {selectedEntry.username}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {selectedEntry.uuid && (
                  <>
                    <PillButton
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const u = selectedEntry.uuid!;
                        setSelectedEntry(null);
                        openInspector(u, 'overview');
                      }}
                    >
                      Inspect Player
                    </PillButton>
                    <PillButton
                      variant="danger"
                      size="sm"
                      icon={<Gavel className="h-3.5 w-3.5" />}
                      onClick={() => {
                        const u = selectedEntry.uuid!;
                        const line = selectedEntry.content;
                        setSelectedEntry(null);
                        openInspector(u, 'punish', {
                          prefillReason: `Chat/Command log violation: "${line.slice(0, 90)}"`,
                        });
                      }}
                    >
                      Quick Punish
                    </PillButton>
                  </>
                )}
                <PillButton
                  variant="primary"
                  size="sm"
                  onClick={() => setSelectedEntry(null)}
                >
                  Done
                </PillButton>
              </div>
            </div>
          )
        }
      >
        <div className="rounded-xl border border-white/[0.08] bg-[#080b0f] p-3 font-mono text-xs space-y-1 max-h-[54vh] overflow-y-auto">
          {contextLoading ? (
            <div className="py-10 text-center text-[#6c7486]">
              Fetching ±20 surrounding messages…
            </div>
          ) : (
            contextLines.map((line) => {
              const isFocus =
                selectedEntry &&
                line.id === selectedEntry.id &&
                line.kind === selectedEntry.kind;
              return (
                <div
                  key={`${line.kind}-${line.id}`}
                  className={`flex items-start gap-2.5 rounded-lg px-2.5 py-1 ${
                    isFocus
                      ? 'bg-indigo-500/22 border border-indigo-400/45 text-white'
                      : 'text-[#d6dbe6]'
                  }`}
                >
                  <span className="text-[#6c7486] shrink-0">
                    {formatTerminalClock(line.timestamp)}
                  </span>
                  <StatusPill
                    tone={line.kind === 'command' ? 'amber' : 'indigo'}
                    className="px-1.5 py-0 text-[9px]"
                  >
                    {line.kind === 'command' ? 'CMD' : 'CHAT'}
                  </StatusPill>
                  <button
                    type="button"
                    onClick={() => line.uuid && openInspector(line.uuid, 'overview')}
                    className="font-semibold text-indigo-300 hover:underline shrink-0 cursor-pointer"
                  >
                    {line.username}:
                  </button>
                  <span className="break-all flex-1">{line.content}</span>
                </div>
              );
            })
          )}
        </div>
      </Modal>
    </div>
  );
}
