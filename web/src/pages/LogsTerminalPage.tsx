import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { GlassSelect, SegmentedControl } from '../components/ui/Controls';
import { PillButton } from '../components/ui/PillButton';
import {
  EmptyState,
  McAvatar,
  Modal,
} from '../components/ui/Primitives';

function logProof(line: TerminalLogEntry) {
  return `[${new Date(line.timestamp).toISOString()} · ${line.serverName} · ${line.kind} #${line.id}] ${line.username}: ${line.content}`;
}

export function LogsTerminalPage() {
  const { openInspector, toast, user } = useWorkstation();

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

  const [selectedEntry, setSelectedEntry] = useState<TerminalLogEntry | null>(null);
  const [contextLines, setContextLines] = useState<TerminalLogEntry[]>([]);
  const [contextLoading, setContextLoading] = useState(false);

  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const loadStream = useCallback(async () => {
    if (document.hidden) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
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
      }>(`/v1/panel/logs/stream?${qs.toString()}`, { signal: controller.signal });

      setEntries(Array.isArray(res?.entries) ? res.entries : []);
      if (Array.isArray(res?.servers)) {
        setServers(res.servers);
      }
    } catch (err: any) {
      if (controller.signal.aborted) return;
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
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [kind, query, useRegex, playerFilter, serverFilter, timeRange, toast]);

  useEffect(() => {
    const t = window.setTimeout(() => loadStream(), 100);
    return () => window.clearTimeout(t);
  }, [loadStream]);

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

  const serverOptions = useMemo(
    () => [
      { value: 'all', label: 'All Servers' },
      ...servers.map((sv) => ({ value: sv, label: sv })),
    ],
    [servers],
  );

  return (
    <div className="flex flex-col h-[calc(100dvh-150px)] md:h-[calc(100dvh-94px)] min-h-[440px] animate-panel-in">
      {/* SINGLE UNIFIED FORENSIC TERMINAL WINDOW (Header + Monospace Stream in one cohesive Candel instrument) */}
      <div className="flex-1 rounded-2xl border border-white/[0.075] bg-[#07090d] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] overflow-hidden flex flex-col min-h-0">
        {/* Integrated Terminal Toolbar */}
        <div className="border-b border-white/[0.065] bg-[#0c0f16] px-3.5 py-2.5 space-y-2 shrink-0">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <SegmentedControl
                size="xs"
                value={kind}
                onChange={setKind}
                items={[
                  { value: 'all', label: 'All' },
                  { value: 'chat', label: 'Chat' },
                  { value: 'command', label: '/Cmds' },
                  ...(user?.isSuperAdmin || user?.permissions?.includes('admin.audit.view.logs') ? [{ value: 'audit' as const, label: 'System' }] : []),
                ]}
              />

              <div className="relative flex items-center">
                <Search className="absolute left-2.5 h-3.5 w-3.5 text-[#8993a8]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={
                    useRegex
                      ? 'Regex: (discord\\.gg|killaura|dupe)…'
                      : 'Search messages or /commands…'
                  }
                  className="h-7 w-52 sm:w-64 rounded-lg glass-input pl-8 pr-12 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => setUseRegex((v) => !v)}
                  title="Toggle Regular Expression matching"
                  className={`absolute right-1 inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold transition-colors cursor-pointer ${
                    useRegex
                      ? 'bg-indigo-500 text-white'
                      : 'text-[#8993a8] hover:text-white'
                  }`}
                >
                  <Code2 className="h-2.5 w-2.5" />
                  <span>.*</span>
                </button>
              </div>

              <div className="relative flex items-center">
                <User className="absolute left-2.5 h-3.5 w-3.5 text-[#8993a8]" />
                <input
                  type="text"
                  value={playerFilter}
                  onChange={(e) => setPlayerFilter(e.target.value)}
                  placeholder="Player / UUID…"
                  className="h-7 w-36 rounded-lg glass-input pl-8 pr-2.5 font-mono text-xs"
                />
              </div>

              <GlassSelect
                size="xs"
                value={serverFilter}
                onChange={setServerFilter}
                options={serverOptions}
                menuMinWidth={148}
              />

              <GlassSelect
                size="xs"
                value={timeRange}
                onChange={(v) => setTimeRange(v as any)}
                menuMinWidth={132}
                options={[
                  { value: '1h', label: 'Last 1h' },
                  { value: '6h', label: 'Last 6h' },
                  { value: '24h', label: 'Last 24h' },
                  { value: '7d', label: 'Last 7d' },
                  { value: 'all', label: 'All Time' },
                ]}
              />
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setLiveTail((v) => !v)}
                className={`inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 font-mono text-[11px] transition-colors cursor-pointer ${
                  liveTail
                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                    : 'glass-control text-[#98a0b3]'
                }`}
              >
                {liveTail ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
                <span>{liveTail ? 'LIVE' : 'PAUSED'}</span>
              </button>

              <button
                type="button"
                onClick={loadStream}
                title="Sync logs"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg glass-control text-[#98a0b3] hover:text-white cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {regexError && (
            <div className="rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-1 font-mono text-[11px] text-red-300">
              {regexError}
            </div>
          )}
        </div>

        {/* Status Subbar */}
        <div className="flex items-center justify-between border-b border-white/[0.045] px-4 py-1.5 font-mono text-[10.5px] text-[#8993a8]">
          <span className="hidden sm:inline">orbital://logs/{kind}</span>
          <span>{entries.length} lines{kind !== 'audit' && ' · select a line for ±20 messages'}</span>
        </div>

        {/* Fixed-Grid Aligned Forensic Stream */}
        <div className="flex-1 overflow-y-auto py-2 font-mono text-xs">
          {loading && entries.length === 0 ? (
            <div className="py-16 text-center text-[#8993a8]">
              Streaming server logs…
            </div>
          ) : entries.length === 0 ? (
            <EmptyState
              icon={<Terminal className="h-5 w-5" />}
              title="No terminal entries match query"
              description="In-game chat messages, /commands, and system logs from connected Minecraft servers stream here."
            />
          ) : (
            entries.map((entry) => (
              <div
                key={`${entry.kind}-${entry.id}`}
                onClick={() => openContext(entry)}
                className="group relative grid grid-cols-[60px_32px_minmax(0,1fr)] sm:grid-cols-[66px_42px_minmax(130px,auto)_1fr] items-baseline gap-2.5 px-4 py-1 hover:bg-white/[0.035] transition-colors cursor-pointer"
              >
                <span className="text-[#555d70] select-none tabular-nums">
                  {formatTerminalClock(entry.timestamp)}
                </span>

                <span
                  className={`text-[10px] font-semibold uppercase ${
                    entry.kind === 'command'
                      ? 'text-amber-300'
                      : entry.kind === 'audit'
                        ? 'text-emerald-300'
                        : 'text-indigo-300'
                  }`}
                >
                  {entry.kind === 'command'
                    ? 'CMD'
                    : entry.kind === 'audit'
                      ? 'SYS'
                      : 'CHAT'}
                </span>

                <span className="hidden sm:inline truncate text-[#c8ceda]">
                  {entry.serverName && (
                    <span className="text-[#8993a8] mr-1.5">[{entry.serverName}]</span>
                  )}
                  <strong className="font-medium text-[#e6e9ef]">
                    {entry.username || 'System'}:
                  </strong>
                </span>

                <span
                  className={`break-all sm:pr-24 ${
                    entry.kind === 'command' ? 'text-amber-100/95' : 'text-[#ededf0]'
                  }`}
                >
                  <span className="sm:hidden font-semibold text-[#c8ceda] mr-1.5">
                    {entry.username || 'System'}:
                  </span>
                  {entry.content}
                </span>

                <div
                  className="hidden group-hover:flex items-center gap-1.5 absolute right-3 top-1/2 -translate-y-1/2 bg-[#0c1018]/95 pl-2 py-0.5 rounded"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={() => openContext(entry)}
                    className="rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] text-indigo-300 hover:bg-indigo-500/25 cursor-pointer"
                  >
                    ±20
                  </button>
                  {entry.uuid && (
                    <button
                      type="button"
                      onClick={() =>
                        openInspector(entry.uuid!, 'punish', {
                          evidence: logProof(entry),
                        })
                      }
                      className="rounded bg-red-500/18 px-1.5 py-0.5 text-[10px] text-red-300 hover:bg-red-500/35 cursor-pointer"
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
        title="Surrounding Context (±20 Messages)"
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
                    size={24}
                  />
                )}
                <span className="font-mono text-xs text-[#98a0b3]">
                  {selectedEntry.username}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <PillButton
                  variant="quiet"
                  size="sm"
                  onClick={() => setSelectedEntry(null)}
                >
                  Close
                </PillButton>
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
                        const evidence = logProof(selectedEntry);
                        setSelectedEntry(null);
                        openInspector(u, 'punish', {
                          evidence,
                        });
                      }}
                    >
                      Quick Punish
                    </PillButton>
                  </>
                )}
              </div>
            </div>
          )
        }
      >
        <div className="rounded-xl border border-white/[0.07] bg-[#07090d] py-2 font-mono text-xs max-h-[54vh] overflow-y-auto">
          {contextLoading ? (
            <div className="py-10 text-center text-[#8993a8]">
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
                  ref={isFocus ? node => { node?.scrollIntoView({ block: 'center' }); } : undefined}
                  key={`${line.kind}-${line.id}`}
                  className={`flex items-baseline gap-2.5 px-3.5 py-1 ${
                    isFocus
                      ? 'border-l-2 border-l-indigo-400 bg-indigo-500/[0.14] text-white'
                      : 'text-[#c8ceda]'
                  }`}
                >
                  <span className="text-[#555d70] shrink-0 tabular-nums">
                    {formatTerminalClock(line.timestamp)}
                  </span>
                  <span
                    className={`w-9 shrink-0 text-[10px] font-semibold uppercase ${
                      line.kind === 'command' ? 'text-amber-300' : 'text-indigo-300'
                    }`}
                  >
                    {line.kind === 'command' ? 'CMD' : 'CHAT'}
                  </span>
                  <button
                    type="button"
                    onClick={() => { if (line.uuid) { setSelectedEntry(null); openInspector(line.uuid, 'overview'); } }}
                    className="font-medium text-indigo-300 hover:underline shrink-0 cursor-pointer"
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
