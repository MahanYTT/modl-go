import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Shield,
  Sparkles,
} from 'lucide-react';
import { ApiError, apiFetch } from '../lib/api';
import { useWorkstation } from '../lib/context';
import { formatCountdown, formatTimestamp } from '../lib/format';
import { GlassSelect, SegmentedControl } from '../components/ui/Controls';
import { PillButton } from '../components/ui/PillButton';
import { GlassPanel, StatusPill } from '../components/ui/Primitives';

const SUPPORT_TYPE_OPTIONS = [
  { value: 'support' as const, label: 'General Support' },
  { value: 'bug' as const, label: 'Bug Report' },
  { value: 'application' as const, label: 'Staff Application' },
];

export function PublicPortalPage({
  initialView = 'portal',
}: {
  initialView?: 'portal' | 'appeal' | 'ticket';
}) {
  const { publicSettings, user, toast } = useWorkstation();
  const navigate = useNavigate();
  const params = useParams<{ id?: string }>();
  const [searchParams] = useSearchParams();

  const [tab, setTab] = useState<'appeal' | 'support' | 'rules' | 'lookup'>(
    initialView === 'appeal'
      ? 'appeal'
      : initialView === 'ticket'
        ? 'lookup'
        : 'appeal',
  );

  // Appeal state + live punishment auto-lookup
  const [punishmentId, setPunishmentId] = useState(
    searchParams.get('id') || searchParams.get('punishmentId') || '',
  );
  const [appealInfo, setAppealInfo] = useState<any | null>(null);
  const [appealInfoLoading, setAppealInfoLoading] = useState(false);
  const [playerName, setPlayerName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [appealReason, setAppealReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [createdTicketId, setCreatedTicketId] = useState<string | null>(null);

  // Support ticket state
  const [supportType, setSupportType] = useState<'support' | 'bug' | 'application'>('support');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportBody, setSupportBody] = useState('');

  // Public Ticket Lookup + Email OTP verification
  const [lookupId, setLookupId] = useState(params.id || '');
  const [publicTicket, setPublicTicket] = useState<any | null>(null);
  const [replyText, setReplyText] = useState('');
  const [needsOtp, setNeedsOtp] = useState(false);
  const [emailHint, setEmailHint] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpToken, setOtpToken] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);

  // Knowledgebase / Rules + Homepage Quick Cards
  const [categories, setCategories] = useState<any[]>([]);
  const [homepageCards, setHomepageCards] = useState<any[]>([]);

  useEffect(() => {
    apiFetch<any>('/v1/public/homepage-cards')
      .then((r) => setHomepageCards(Array.isArray(r?.cards) ? r.cards : []))
      .catch(() => setHomepageCards([]));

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

  // Debounced live Punishment ID auto-lookup on Appeal tab
  useEffect(() => {
    const clean = punishmentId.trim().replace(/^#/, '');
    setAppealInfo(null);
    setAppealInfoLoading(false);
    if (tab !== 'appeal' || clean.length < 4) {
      setAppealInfo(null);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setAppealInfoLoading(true);
      try {
        const info = await apiFetch<any>(
          `/v1/public/punishment/${encodeURIComponent(clean)}/appeal-info`,
        );
        if (!cancelled) setAppealInfo(info);
      } catch (err: any) {
        if (!cancelled) {
          if (err instanceof ApiError && err.status === 400) {
            setAppealInfo({
              id: clean,
              type: 'Pending Activation',
              active: true,
              pendingStart: true,
              notice: err.message,
            });
          } else {
            setAppealInfo(null);
          }
        }
      } finally {
        if (!cancelled) setAppealInfoLoading(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [punishmentId, tab]);

  const fetchPublicTicket = async (rawId: string, token = otpToken) => {
    const cleanId = rawId.trim().replace(/^#/, '');
    if (!cleanId) return;
    const qs = token ? `?token=${encodeURIComponent(token)}` : '';
    try {
      const t = await apiFetch<any>(
        `/v1/public/tickets/${encodeURIComponent(cleanId)}${qs}`,
      );
      setPublicTicket(t);
      setNeedsOtp(false);
    } catch (err: any) {
      setPublicTicket(null);
      if (err instanceof ApiError && err.status === 403) {
        setPublicTicket(null);
        setNeedsOtp(true);
      } else {
        toast({
          title: 'Ticket not found',
          description: err?.message,
          tone: 'error',
        });
      }
    }
  };

  useEffect(() => {
    if (params.id) {
      setTab('lookup');
      setLookupId(params.id);
      fetchPublicTicket(params.id);
    }
  }, [params.id]);

  const handleRequestOtp = async () => {
    const cleanId = lookupId.trim().replace(/^#/, '');
    if (!cleanId) return;
    setOtpBusy(true);
    try {
      const res = await apiFetch<any>(
        `/v1/public/tickets/${encodeURIComponent(cleanId)}/request-verification`,
        { method: 'POST' },
      );
      setEmailHint(res?.emailHint || 'your ticket email');
      toast({
        title: 'Verification code sent',
        description: res?.emailHint ? `Sent to ${res.emailHint}` : undefined,
      });
    } catch (err: any) {
      toast({ title: 'Could not send code', description: err?.message, tone: 'error' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = lookupId.trim().replace(/^#/, '');
    if (!cleanId || !otpCode.trim()) return;
    setOtpBusy(true);
    try {
      const res = await apiFetch<any>(
        `/v1/public/tickets/${encodeURIComponent(cleanId)}/verify`,
        {
          method: 'POST',
          body: { code: otpCode.trim() },
        },
      );
      const token = res?.token || '';
      setOtpToken(token);
      await fetchPublicTicket(cleanId, token);
      toast({ title: 'Ticket verified & unlocked', tone: 'success' });
    } catch (err: any) {
      toast({ title: 'Verification failed', description: err?.message, tone: 'error' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleCreatePublicTicket = async (
    e: React.FormEvent,
    type: string,
    subject: string,
    description: string,
  ) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      const token = searchParams.get('token');
      const reference = punishmentId.trim().replace(/^#/, '');
      const isAppeal = type === 'appeal';
      if (isAppeal && (!appealInfo?.playerUuid || reference !== appealInfo.id || !appealInfo.appealable || !appealInfo.active)) {
        throw new Error('Enter the ID of an active, appealable sanction.');
      }
      const res = isAppeal ? await apiFetch<any>(
        '/v1/public/appeals' + (token ? '?token=' + encodeURIComponent(token) : ''), {
          method: 'POST',
          body: { punishmentId: reference, playerUuid: appealInfo.playerUuid,
            email: contactEmail.trim(), reason: appealReason.trim(),
            additionalData: { submittedUsername: playerName.trim() } },
        }) : await apiFetch<any>('/v1/public/tickets', {
        method: 'POST',
        body: {
          type,
          subject,
          description,
          creatorName: playerName.trim() || 'Player',
          creatorEmail: contactEmail.trim() || undefined,
          formData: {
            minecraftUsername: playerName.trim(),
            punishmentId: punishmentId.trim().replace(/^#/, ''),
            email: contactEmail.trim() || undefined,
            details: description,
          },
        },
      });
      const id = res?.appealId || res?.id || res?.ticketId || res?.ticket?.id;
      if (!id) throw new Error('Missing ticket reference. Check your email before resubmitting.');
      setCreatedTicketId(id);
      toast({ title: `Submitted #${id || ''}` });
    } catch (err: any) {
      toast({ title: 'Submission failed', description: err?.message, tone: 'error' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    await fetchPublicTicket(lookupId);
  };

  const handlePublicReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!publicTicket?.id || !replyText.trim()) return;
    const qs = otpToken ? `?token=${encodeURIComponent(otpToken)}` : '';
    try {
      await apiFetch(`/v1/public/tickets/${publicTicket.id}/replies${qs}`, {
        method: 'POST',
        body: {
          name: publicTicket.creatorName || playerName || 'Player',
          content: replyText.trim(),
        },
      });
      setReplyText('');
      await fetchPublicTicket(publicTicket.id, otpToken);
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
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-400/28 bg-indigo-500/14">
              <img src="/orbit.svg" alt="" className="size-full p-0.5" />
            </div>
            <div>
              <h1 className="text-[17px] font-semibold tracking-tight text-white">
                {serverTitle} · Support & Appeals
              </h1>
              <p className="text-xs text-[#98a0b3]">
                Submit punishment appeals, support requests, or review network rules
              </p>
            </div>
          </div>

          <PillButton
            variant="ghost"
            size="sm"
            icon={<ArrowLeft className="h-3.5 w-3.5" />}
            onClick={() => navigate(user?.authenticated ? '/' : '/login')}
          >
            {user?.authenticated ? 'Back to Orbital Control' : 'Staff Sign In'}
          </PillButton>
        </div>

        {/* Configured Portal Homepage Quick Cards */}
        {homepageCards.length > 0 && (
          <div
            className={`grid gap-3 ${
              homepageCards.length === 1
                ? 'grid-cols-1'
                : homepageCards.length === 2
                  ? 'grid-cols-1 sm:grid-cols-2'
                  : 'grid-cols-1 sm:grid-cols-3'
            }`}
          >
            {homepageCards.map((c: any) => (
              <GlassPanel
                key={c.id}
                className={`p-4 flex gap-3 ${
                  homepageCards.length === 1
                    ? 'flex-col sm:flex-row sm:items-center sm:justify-between'
                    : 'flex-col justify-between'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
                    <h3 className="text-xs font-semibold text-white">{c.title}</h3>
                  </div>
                  {c.description && (
                    <p className="mt-1 text-xs text-[#98a0b3] leading-relaxed">
                      {c.description}
                    </p>
                  )}
                </div>
                {c.actionUrl && (
                  <a
                    href={c.actionUrl}
                    target={c.actionUrl.startsWith('http') ? '_blank' : undefined}
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 shrink-0 text-xs font-medium text-indigo-300 hover:text-white transition-colors"
                  >
                    <span>{c.actionButtonText || 'Open'}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </GlassPanel>
            ))}
          </div>
        )}

        {/* Calm Segmented Portal Switcher */}
        <div>
          <SegmentedControl
            className="max-sm:grid! max-sm:grid-cols-2 max-sm:w-full max-sm:[&>button]:justify-center"
            value={tab}
            onChange={(next) => {
              setTab(next);
              setCreatedTicketId(null);
            }}
            items={[
              { value: 'appeal', label: 'Punishment Appeal' },
              { value: 'support', label: 'Support & Bugs' },
              { value: 'lookup', label: 'Track Ticket' },
              { value: 'rules', label: 'Rules & Guides' },
            ]}
          />
        </div>

        {createdTicketId && (
          <GlassPanel className="p-4 border-emerald-500/28 bg-emerald-500/10">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-emerald-200">
                  Ticket Submitted Successfully
                </h3>
                <p className="mt-0.5 text-xs text-emerald-100/80">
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
                  fetchPublicTicket(createdTicketId);
                }}
              >
                Track Status
              </PillButton>
            </div>
          </GlassPanel>
        )}

        {tab === 'appeal' && !createdTicketId && (
          <GlassPanel className="p-6">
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
              <div>
                <h2 className="text-[15px] font-semibold text-white">
                  Submit a Ban or Mute Appeal
                </h2>
                <p className="mt-0.5 text-xs text-[#8993a8]">
                  Provide your disconnect reference ID so moderators can review logs and proof quickly.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs text-[#98a0b3] mb-1.5">
                    Minecraft Username
                  </label>
                  <input
                    type="text"
                    required
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="Your in-game name"
                    className="w-full h-9 rounded-xl glass-input px-3.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#98a0b3] mb-1.5">
                    Punishment ID
                  </label>
                  <input
                    type="text"
                    value={punishmentId} required
                    onChange={(e) => setPunishmentId(e.target.value)}
                    placeholder="e.g. a1b2c3d4e5f6"
                    className="w-full h-9 rounded-xl glass-input px-3.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#98a0b3] mb-1.5">
                    Contact Email
                  </label>
                  <input
                    type="email" required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-9 rounded-xl glass-input px-3.5 text-xs"
                  />
                </div>
              </div>

              {/* Live Punishment Verification Banner */}
              {appealInfoLoading ? (
                <div className="rounded-xl glass-well px-3.5 py-2.5 text-xs text-[#98a0b3]">
                  Looking up sanction #{punishmentId.trim()}…
                </div>
              ) : appealInfo ? (
                <div className="rounded-xl border-l-2 border-l-indigo-400 glass-well p-3.5 space-y-1.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                      <span className="font-semibold text-white">
                        Verified Sanction #{appealInfo.id} · {appealInfo.type}
                      </span>
                    </div>
                    <StatusPill tone={appealInfo.active ? 'crimson' : 'emerald'}>
                      {appealInfo.active
                        ? appealInfo.expires
                          ? `Active · ${formatCountdown(appealInfo.expires)}`
                          : 'Active · Permanent'
                        : 'Inactive / Expired'}
                    </StatusPill>
                  </div>
                  <div className="font-mono text-[11px] text-[#98a0b3]">
                    {appealInfo.pendingStart
                      ? appealInfo.notice
                      : `Issued: ${formatTimestamp(appealInfo.issued)}`}
                    {appealInfo.appealable === false && (
                      <span className="ml-2 text-red-300">
                        (Marked non-appealable by administration)
                      </span>
                    )}
                  </div>
                </div>
              ) : punishmentId.trim().length >= 4 ? (
                <p className="text-xs text-amber-300">Enter the reference from your disconnect message to verify the sanction.</p>
              ) : null}

              <div>
                <label className="block text-xs text-[#98a0b3] mb-1.5">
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

              <div className="flex justify-end">
                <PillButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={submitting}
                  disabled={appealInfoLoading || !appealInfo?.active || !appealInfo?.appealable || appealInfo?.id !== punishmentId.trim().replace(/^#/, '')}
                >
                  Submit Appeal
                </PillButton>
              </div>
            </form>
          </GlassPanel>
        )}

        {tab === 'support' && !createdTicketId && (
          <GlassPanel className="p-6">
            <form
              onSubmit={(e) =>
                handleCreatePublicTicket(e, supportType, supportSubject, supportBody)
              }
              className="space-y-4"
            >
              <div>
                <h2 className="text-[15px] font-semibold text-white">
                  Open a Support Ticket
                </h2>
                <p className="mt-0.5 text-xs text-[#8993a8]">
                  Report bugs, billing or gameplay issues, or submit a staff application.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div>
                  <label className="block text-xs text-[#98a0b3] mb-1.5">
                    Ticket Type
                  </label>
                  <GlassSelect
                    value={supportType}
                    onChange={setSupportType}
                    options={SUPPORT_TYPE_OPTIONS}
                    size="md"
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#98a0b3] mb-1.5">
                    Minecraft Username
                  </label>
                  <input
                    type="text"
                    required
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    placeholder="Your in-game name"
                    className="w-full h-9 rounded-xl glass-input px-3.5 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#98a0b3] mb-1.5">
                    Contact Email (optional)
                  </label>
                  <input
                    type="email"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-9 rounded-xl glass-input px-3.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#98a0b3] mb-1.5">Subject</label>
                <input
                  type="text"
                  required
                  value={supportSubject}
                  onChange={(e) => setSupportSubject(e.target.value)}
                  placeholder="Short summary…"
                  className="w-full h-9 rounded-xl glass-input px-3.5 text-xs"
                />
              </div>

              <div>
                <label className="block text-xs text-[#98a0b3] mb-1.5">Description</label>
                <textarea
                  rows={5}
                  required
                  value={supportBody}
                  onChange={(e) => setSupportBody(e.target.value)}
                  placeholder="Include full details…"
                  className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs"
                />
              </div>

              <div className="flex justify-end">
                <PillButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={submitting}
                >
                  Submit Ticket
                </PillButton>
              </div>
            </form>
          </GlassPanel>
        )}

        {tab === 'lookup' && (
          <GlassPanel className="p-6 space-y-4">
            <form onSubmit={handleLookup} className="flex gap-2">
              <input
                type="text"
                value={lookupId}
                onChange={(e) => { setLookupId(e.target.value); setOtpToken(''); setNeedsOtp(false); setPublicTicket(null); }}
                placeholder="Enter Ticket Reference ID (e.g. APPEAL-123456)…"
                className="flex-1 h-9 rounded-xl glass-input px-3.5 font-mono text-xs"
              />
              <PillButton type="submit" variant="primary" size="md">
                Check Status
              </PillButton>
            </form>

            {needsOtp && (
              <div className="rounded-xl border-l-2 border-l-amber-400 glass-well p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-amber-200">
                    <KeyRound className="h-4 w-4 text-amber-300" />
                    <span>
                      Email Verification Required for #{lookupId.trim().replace(/^#/, '')}
                    </span>
                  </div>
                  <PillButton
                    variant="amber"
                    size="xs"
                    loading={otpBusy}
                    onClick={handleRequestOtp}
                  >
                    Send 6-Digit Code
                  </PillButton>
                </div>
                {emailHint && (
                  <p className="text-amber-100/80">
                    Enter the 6-digit verification code sent to <strong>{emailHint}</strong>.
                  </p>
                )}
                <form onSubmit={handleVerifyOtp} className="flex gap-2">
                  <input
                    type="text"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="6-digit code…"
                    className="w-40 h-8 rounded-lg glass-input px-3 font-mono text-xs tracking-widest"
                  />
                  <PillButton
                    type="submit"
                    variant="primary"
                    size="sm"
                    loading={otpBusy}
                    disabled={otpCode.trim().length < 4}
                  >
                    Verify & Unlock
                  </PillButton>
                </form>
              </div>
            )}

            {publicTicket && (
              <div className="space-y-3 pt-3 border-t border-white/[0.07]">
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

                <div className="divide-y divide-white/[0.055] rounded-xl glass-well overflow-hidden">
                  {(publicTicket.replies || []).map((rp: any) => (
                    <div key={rp.id} className="p-3.5 text-xs">
                      <div className="flex justify-between text-[11px] text-[#98a0b3] mb-1">
                        <span className="font-semibold text-white">{rp.name}</span>
                        <span className="font-mono tabular-nums">
                          {formatTimestamp(rp.created)}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-[#e6e9ef]">{rp.content}</p>
                    </div>
                  ))}
                </div>

                {!publicTicket.locked && (
                  <form onSubmit={handlePublicReply} className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Add a reply…"
                      className="flex-1 h-9 rounded-xl glass-input px-3.5 text-xs"
                    />
                    <PillButton type="submit" variant="indigo" size="md">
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
              <GlassPanel className="p-8 text-center text-xs text-[#8993a8]">
                No public rules or guides published yet. Staff can publish articles in Settings → Rules & Import.
              </GlassPanel>
            ) : (
              categories.map((cat: any) => (
                <GlassPanel key={cat.id} className="overflow-hidden">
                  <div className="border-b border-white/[0.065] px-5 py-3.5">
                    <h3 className="text-sm font-semibold text-white">{cat.name}</h3>
                    {cat.description && (
                      <p className="mt-0.5 text-xs text-[#98a0b3]">{cat.description}</p>
                    )}
                  </div>
                  <div className="divide-y divide-white/[0.055]">
                    {(cat.articles || []).map((art: any) => (
                      <div key={art.id} className="px-5 py-3.5">
                        <h4 className="text-xs font-semibold text-white">
                          {art.title}
                        </h4>
                        <p className="mt-1 text-xs text-[#98a0b3] whitespace-pre-wrap leading-relaxed">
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
