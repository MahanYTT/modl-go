import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  BookOpen,
  Gavel,
  Inbox,
  Send,
  Shield,
} from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import { formatTimestamp } from '../lib/format';
import { PillButton } from '../components/ui/PillButton';
import { GlassPanel, StatusPill } from '../components/ui/Primitives';

export function PublicPortalPage({
  initialView = 'portal',
}: {
  initialView?: 'portal' | 'appeal' | 'ticket';
}) {
  const { publicSettings, user, toast } = useWorkstation();
  const navigate = useNavigate();
  const params = useParams<{ id?: string }>();

  const [tab, setTab] = useState<'appeal' | 'support' | 'rules' | 'lookup'>(
    initialView === 'appeal'
      ? 'appeal'
      : initialView === 'ticket'
        ? 'lookup'
        : 'appeal',
  );

  // Appeal state
  const [punishmentId, setPunishmentId] = useState('');
  const [playerName, setPlayerName] = useState('');
  const [appealReason, setAppealReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [createdTicketId, setCreatedTicketId] = useState<string | null>(null);

  // Support ticket state
  const [supportType, setSupportType] = useState<'support' | 'bug' | 'application'>('support');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportBody, setSupportBody] = useState('');

  // Public Ticket Lookup
  const [lookupId, setLookupId] = useState(params.id || '');
  const [publicTicket, setPublicTicket] = useState<any | null>(null);
  const [replyText, setReplyText] = useState('');

  // Knowledgebase / Rules
  const [categories, setCategories] = useState<any[]>([]);

  useEffect(() => {
    (async () => {
      try {
        const r = await apiFetch<any>('/v1/public/knowledgebase/categories');
        const cats = Array.isArray(r?.categories) ? r.categories : [];
        const hydrated = await Promise.all(
          cats.map(async (cat: any) => {
            try {
              const artRes = await apiFetch<any>(
                `/v1/public/knowledgebase/categories/${encodeURIComponent(cat.id)}/articles`,
              );
              const fullArticles = Array.isArray(artRes?.articles)
                ? artRes.articles
                : Array.isArray(cat.articles)
                  ? cat.articles
                  : [];
              return { ...cat, articles: fullArticles };
            } catch {
              return cat;
            }
          }),
        );
        setCategories(hydrated);
      } catch {
        setCategories([]);
      }
    })();
  }, []);

  useEffect(() => {
    if (params.id) {
      setTab('lookup');
      setLookupId(params.id);
      apiFetch<any>(`/v1/public/tickets/${encodeURIComponent(params.id)}`)
        .then(setPublicTicket)
        .catch(() => {});
    }
  }, [params.id]);

  const handleCreatePublicTicket = async (
    e: React.FormEvent,
    type: string,
    subject: string,
    description: string,
  ) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const res = await apiFetch<any>('/v1/public/tickets', {
        method: 'POST',
        body: {
          type,
          subject,
          description,
          creatorName: playerName.trim() || 'Player',
          formData: {
            minecraftUsername: playerName.trim(),
            punishmentId: punishmentId.trim(),
            details: description,
          },
        },
      });
      const id = res?.id || res?.ticketId || res?.ticket?.id;
      setCreatedTicketId(id || 'Submitted');
      toast({ title: `Submitted #${id || ''}` });
    } catch (err: any) {
      toast({ title: 'Submission failed', description: err?.message, tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupId.trim()) return;
    try {
      const t = await apiFetch<any>(
        `/v1/public/tickets/${encodeURIComponent(lookupId.trim().replace(/^#/, ''))}`,
      );
      setPublicTicket(t);
    } catch (err: any) {
      toast({ title: 'Ticket not found', description: err?.message, tone: 'error' });
    }
  };

  const handlePublicReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publicTicket?.id || !replyText.trim()) return;
    try {
      await apiFetch(`/v1/public/tickets/${publicTicket.id}/replies`, {
        method: 'POST',
        body: {
          name: publicTicket.creatorName || playerName || 'Player',
          content: replyText.trim(),
        },
      });
      setReplyText('');
      const refreshed = await apiFetch<any>(`/v1/public/tickets/${publicTicket.id}`);
      setPublicTicket(refreshed);
      toast({ title: 'Reply posted' });
    } catch (err: any) {
      toast({ title: 'Could not reply', description: err?.message, tone: 'error' });
    }
  };

  const serverTitle = publicSettings?.serverDisplayName || 'OrbitalSMP';

  return (
    <div className="workstation-mesh min-h-screen text-[#f4f5f7] p-4 sm:p-8">
      <div className="mx-auto max-w-3xl space-y-6 animate-panel-in">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl border border-indigo-400/30 bg-indigo-500/15">
              <Shield className="h-5 w-5 text-indigo-300" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">
                {serverTitle} · Player Support & Appeals
              </h1>
              <p className="text-xs text-[#a1a8b8]">
                Submit punishment appeals, support tickets, or read network rules
              </p>
            </div>
          </div>

          <PillButton
            variant="ghost"
            size="sm"
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={() => navigate(user?.authenticated ? '/' : '/login')}
          >
            {user?.authenticated ? 'Back to Workstation' : 'Staff Sign In'}
          </PillButton>
        </div>

        {/* Navigation Pills */}
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: 'appeal' as const, label: 'Punishment Appeal', icon: Gavel },
            { id: 'support' as const, label: 'Support / Bug Report', icon: Inbox },
            { id: 'lookup' as const, label: 'Check Ticket Status', icon: Send },
            { id: 'rules' as const, label: 'Rules & Guides', icon: BookOpen },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <PillButton
                key={t.id}
                variant={tab === t.id ? 'indigo' : 'ghost'}
                size="sm"
                icon={<Icon className="h-3.5 w-3.5" />}
                onClick={() => {
                  setTab(t.id);
                  setCreatedTicketId(null);
                }}
              >
                {t.label}
              </PillButton>
            );
          })}
        </div>

        {createdTicketId && (
          <GlassPanel className="p-5 border-emerald-500/30 bg-emerald-500/10">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-emerald-200">
                  Ticket Submitted Successfully
                </h3>
                <p className="mt-1 text-xs text-emerald-100/80">
                  Save your reference ID:{' '}
                  <strong className="font-mono">#{createdTicketId}</strong>
                </p>
              </div>
              <PillButton
                variant="success"
                size="sm"
                onClick={() => {
                  setLookupId(createdTicketId);
                  setTab('lookup');
                }}
              >
                Track Status
              </PillButton>
            </div>
          </GlassPanel>
        )}

        {tab === 'appeal' && (
          <GlassPanel elevated className="p-6">
            <form
              onSubmit={(e) =>
                handleCreatePublicTicket(
                  e,
                  'appeal',
                  `Punishment Appeal (${playerName || punishmentId || 'Player'})`,
                  `Punishment ID: ${punishmentId}\nUsername: ${playerName}\n\nAppeal Statement:\n${appealReason}`,
                )
              }
              className="space-y-4"
            >
              <h2 className="text-base font-semibold text-white">
                Submit a Ban or Mute Appeal
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs text-[#a1a8b8] mb-1">
                    Minecraft Username
                  </label>
                  <input
                    type="text"
                    required
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="Your in-game name"
                    className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#a1a8b8] mb-1">
                    Punishment ID (shown on disconnect screen)
                  </label>
                  <input
                    type="text"
                    value={punishmentId}
                    onChange={(e) => setPunishmentId(e.target.value)}
                    placeholder="e.g. a1b2c3d4e5f6"
                    className="w-full rounded-xl glass-input px-3.5 py-2.5 font-mono text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">
                  Why should this sanction be appealed or reduced?
                </label>
                <textarea
                  rows={5}
                  required
                  value={appealReason}
                  onChange={(e) => setAppealReason(e.target.value)}
                  placeholder="Explain what happened honestly and include any relevant proof…"
                  className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs"
                />
              </div>
              <PillButton
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
              >
                Submit Appeal
              </PillButton>
            </form>
          </GlassPanel>
        )}

        {tab === 'support' && (
          <GlassPanel elevated className="p-6">
            <form
              onSubmit={(e) =>
                handleCreatePublicTicket(e, supportType, supportSubject, supportBody)
              }
              className="space-y-4"
            >
              <h2 className="text-base font-semibold text-white">
                Open a Support Ticket
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs text-[#a1a8b8] mb-1">
                    Ticket Type
                  </label>
                  <select
                    value={supportType}
                    onChange={(e) => setSupportType(e.target.value as any)}
                    className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs bg-[#12161f]"
                  >
                    <option value="support">General Support</option>
                    <option value="bug">Bug Report</option>
                    <option value="application">Staff Application</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#a1a8b8] mb-1">
                    Minecraft Username
                  </label>
                  <input
                    type="text"
                    required
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="Your in-game name"
                    className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={supportSubject}
                  onChange={(e) => setSupportSubject(e.target.value)}
                  placeholder="Short summary…"
                  className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs text-[#a1a8b8] mb-1">Description</label>
                <textarea
                  rows={5}
                  required
                  value={supportBody}
                  onChange={(e) => setSupportBody(e.target.value)}
                  placeholder="Include full details…"
                  className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs"
                />
              </div>
              <PillButton
                type="submit"
                variant="primary"
                size="lg"
                loading={submitting}
              >
                Submit Ticket
              </PillButton>
            </form>
          </GlassPanel>
        )}

        {tab === 'lookup' && (
          <GlassPanel elevated className="p-6 space-y-4">
            <form onSubmit={handleLookup} className="flex gap-2">
              <input
                type="text"
                value={lookupId}
                onChange={(e) => setLookupId(e.target.value)}
                placeholder="Enter Ticket ID (e.g. APPEAL-123456)…"
                className="flex-1 rounded-xl glass-input px-3.5 py-2.5 font-mono text-xs"
              />
              <PillButton type="submit" variant="primary" size="md">
                Check Status
              </PillButton>
            </form>

            {publicTicket && (
              <div className="space-y-3 pt-2 border-t border-white/[0.08]">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-mono text-xs text-indigo-300">
                      #{publicTicket.id}
                    </span>
                    <h3 className="text-sm font-semibold text-white">
                      {publicTicket.subject}
                    </h3>
                  </div>
                  <StatusPill
                    tone={
                      String(publicTicket.status).toLowerCase() === 'closed'
                        ? 'emerald'
                        : 'amber'
                    }
                  >
                    {publicTicket.status}
                  </StatusPill>
                </div>

                <div className="space-y-2">
                  {(publicTicket.replies || []).map((rp: any) => (
                    <div
                      key={rp.id}
                      className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 text-xs"
                    >
                      <div className="flex justify-between text-[11px] text-[#a1a8b8] mb-1">
                        <span className="font-semibold text-white">{rp.name}</span>
                        <span className="font-mono">{formatTimestamp(rp.created)}</span>
                      </div>
                      <p className="whitespace-pre-wrap text-[#e5e7eb]">{rp.content}</p>
                    </div>
                  ))}
                </div>

                {!publicTicket.locked && (
                  <form onSubmit={handlePublicReply} className="flex gap-2 pt-2">
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Add a reply…"
                      className="flex-1 rounded-xl glass-input px-3.5 py-2 text-xs"
                    />
                    <PillButton type="submit" variant="indigo" size="sm">
                      Reply
                    </PillButton>
                  </form>
                )}
              </div>
            )}
          </GlassPanel>
        )}

        {tab === 'rules' && (
          <div className="space-y-4">
            {categories.length === 0 ? (
              <GlassPanel className="p-8 text-center text-xs text-[#6c7486]">
                No public knowledgebase articles published yet. Staff can publish rules in Settings → Knowledgebase.
              </GlassPanel>
            ) : (
              categories.map((cat: any) => (
                <GlassPanel key={cat.id} className="p-5 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">{cat.name}</h3>
                    {cat.description && (
                      <p className="text-xs text-[#a1a8b8]">{cat.description}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    {(cat.articles || []).map((art: any) => (
                      <div
                        key={art.id}
                        className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-3.5"
                      >
                        <h4 className="text-xs font-semibold text-white">
                          {art.title}
                        </h4>
                        <p className="mt-1 text-xs text-[#a1a8b8] whitespace-pre-wrap">
                          {art.content}
                        </p>
                      </div>
                    ))}
                  </div>
                </GlassPanel>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
