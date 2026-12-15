import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Database,
  Eye,
  EyeOff,
  Fingerprint,
  Globe,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Save,
  Send,
  Server,
  Tag,
  Trash2,
  Webhook,
  Zap,
} from 'lucide-react';
import {
  apiFetch,
  performPasskeyRegistration,
} from '../../lib/api';
import { useWorkstation } from '../../lib/context';
import { formatTimestamp } from '../../lib/format';
import type { QuickResponseCategory, TicketLabel } from '../../lib/types';
import { PillButton } from '../ui/PillButton';
import { GlassPanel, McAvatar, StatusPill } from '../ui/Primitives';

/* ============================================================================
   1. TICKETS, QUICK RESPONSES & LABELS TAB
   ============================================================================ */
export function TicketsSettingsTab() {
  const { toast } = useWorkstation();

  const [labels, setLabels] = useState<TicketLabel[]>([]);
  const [labelsVer, setLabelsVer] = useState(0);
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelColor, setNewLabelColor] = useState('#6366f1');
  const [newLabelDesc, setNewLabelDesc] = useState('');

  const [categories, setCategories] = useState<QuickResponseCategory[]>([]);
  const [qrVer, setQrVer] = useState(0);
  const [newQrTitle, setNewQrTitle] = useState('');
  const [newQrMsg, setNewQrMsg] = useState('');
  const [newQrClose, setNewQrClose] = useState(true);

  useEffect(() => {
    apiFetch<any>('/v1/panel/settings/ticket-labels')
      .then((r) => {
        setLabels(r?.data?.labels || r?.labels || []);
        if (r?.meta?.version) setLabelsVer(Number(r.meta.version));
      })
      .catch(() => {});

    apiFetch<any>('/v1/panel/settings/quick-responses')
      .then((r) => {
        setCategories(r?.data?.categories || r?.categories || []);
        if (r?.meta?.version) setQrVer(Number(r.meta.version));
      })
      .catch(() => {});
  }, []);

  const saveLabels = async (next: TicketLabel[]) => {
    try {
      const res = await apiFetch<any>('/v1/panel/settings/ticket-labels', {
        method: 'PATCH',
        body: { expectedVersion: labelsVer, labels: next },
      });
      setLabels(next);
      if (res?.meta?.version) setLabelsVer(Number(res.meta.version));
      toast({ title: 'Ticket labels saved' });
    } catch (err: any) {
      toast({ title: 'Label save failed', description: err?.message, tone: 'error' });
    }
  };

  const saveQuickResponses = async (next: QuickResponseCategory[]) => {
    try {
      const res = await apiFetch<any>('/v1/panel/settings/quick-responses', {
        method: 'PATCH',
        body: { expectedVersion: qrVer, categories: next },
      });
      setCategories(next);
      if (res?.meta?.version) setQrVer(Number(res.meta.version));
      toast({ title: 'Quick responses saved' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, tone: 'error' });
    }
  };

  const handleAddLabel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabelName.trim()) return;
    const next: TicketLabel[] = [
      ...labels,
      {
        id: `lbl_${Date.now()}`,
        name: newLabelName.trim(),
        color: newLabelColor,
        description: newLabelDesc.trim() || undefined,
      },
    ];
    setNewLabelName('');
    setNewLabelDesc('');
    saveLabels(next);
  };

  const handleAddMacro = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQrTitle.trim() || !newQrMsg.trim()) return;
    const next = [...categories];
    if (next.length === 0) {
      next.push({
        id: 'default_macros',
        name: 'Moderation Macros',
        ticketTypes: ['chat_report', 'player_report', 'appeal', 'support'],
        order: 0,
        actions: [],
      });
    }
    next[0] = {
      ...next[0],
      actions: [
        ...(next[0].actions || []),
        {
          id: `qr_${Date.now()}`,
          name: newQrTitle.trim(),
          message: newQrMsg.trim(),
          closeTicket: newQrClose,
          order: (next[0].actions?.length || 0) + 1,
        },
      ],
    };
    setNewQrTitle('');
    setNewQrMsg('');
    saveQuickResponses(next);
  };

  return (
    <div className="space-y-5">
      {/* Labels CRUD */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Tag className="h-4 w-4 text-indigo-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">Ticket & Triage Labels</h3>
            <p className="text-xs text-[#6c7486]">
              Color-coded labels available for 1-click tagging inside /tickets
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {labels.map((l) => (
            <div
              key={l.id}
              className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] px-3 py-1 text-xs"
            >
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: l.color }}
              />
              <span className="font-medium text-white">{l.name}</span>
              <button
                type="button"
                onClick={() => saveLabels(labels.filter((x) => x.id !== l.id))}
                className="text-[#6c7486] hover:text-red-400 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
          {labels.length === 0 && (
            <span className="text-xs text-[#6c7486]">No labels created yet.</span>
          )}
        </div>

        <form onSubmit={handleAddLabel} className="flex flex-wrap items-center gap-2.5">
          <input
            type="color"
            value={newLabelColor}
            onChange={(e) => setNewLabelColor(e.target.value)}
            className="h-9 w-10 rounded-lg bg-transparent cursor-pointer"
          />
          <input
            type="text"
            value={newLabelName}
            onChange={(e) => setNewLabelName(e.target.value)}
            placeholder="Label name (e.g. Needs Senior)"
            className="rounded-xl glass-input px-3 py-2 text-xs"
          />
          <input
            type="text"
            value={newLabelDesc}
            onChange={(e) => setNewLabelDesc(e.target.value)}
            placeholder="Optional description…"
            className="flex-1 min-w-[180px] rounded-xl glass-input px-3 py-2 text-xs"
          />
          <PillButton
            type="submit"
            variant="primary"
            size="sm"
            icon={<Plus className="h-3.5 w-3.5" />}
          >
            Add Label
          </PillButton>
        </form>
      </GlassPanel>

      {/* Quick Responses Macros */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Zap className="h-4 w-4 text-amber-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              1-Click Quick Response Macros
            </h3>
            <p className="text-xs text-[#6c7486]">
              Instant canned replies & auto-close macros shown in the ticket composer bar
            </p>
          </div>
        </div>

        <div className="space-y-2">
          {categories.flatMap((cat) =>
            (cat.actions || []).map((act) => (
              <div
                key={act.id}
                className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-white">{act.name}</span>
                    {act.closeTicket && (
                      <StatusPill tone="emerald">Auto-Closes Ticket</StatusPill>
                    )}
                  </div>
                  <p className="mt-1 text-[#a1a8b8] line-clamp-2">{act.message}</p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    saveQuickResponses(
                      categories.map((c) => ({
                        ...c,
                        actions: (c.actions || []).filter((a) => a.id !== act.id),
                      })),
                    )
                  }
                  className="text-[#6c7486] hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )),
          )}
        </div>

        <form onSubmit={handleAddMacro} className="space-y-2.5 pt-1">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={newQrTitle}
              onChange={(e) => setNewQrTitle(e.target.value)}
              placeholder="Macro title (e.g. Appeal Accepted)"
              className="flex-1 min-w-[200px] rounded-xl glass-input px-3 py-2 text-xs"
            />
            <label className="inline-flex items-center gap-2 text-xs text-[#a1a8b8] cursor-pointer">
              <input
                type="checkbox"
                checked={newQrClose}
                onChange={(e) => setNewQrClose(e.target.checked)}
                className="accent-indigo-500"
              />
              <span>Close ticket automatically</span>
            </label>
          </div>
          <div className="flex gap-2">
            <textarea
              rows={2}
              value={newQrMsg}
              onChange={(e) => setNewQrMsg(e.target.value)}
              placeholder="Message sent to the player when clicked…"
              className="flex-1 rounded-xl glass-input px-3 py-2 text-xs"
            />
            <PillButton
              type="submit"
              variant="primary"
              size="md"
              icon={<Plus className="h-3.5 w-3.5" />}
            >
              Add Macro
            </PillButton>
          </div>
        </form>
      </GlassPanel>
    </div>
  );
}

/* ============================================================================
   2. DISCORD WEBHOOKS TAB
   ============================================================================ */
export function WebhooksSettingsTab() {
  const { toast } = useWorkstation();
  const [ws, setWs] = useState({
    enabled: false,
    discordWebhookUrl: '',
    discordAdminRoleId: '',
    botName: 'OrbitalSMP Modl',
    avatarUrl: '',
    notifications: {
      newTickets: true,
      newPunishments: true,
      auditLogs: false,
    },
  });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    apiFetch<any>('/v1/panel/settings/webhooks')
      .then((res) => {
        if (res) {
          setWs({
            enabled: Boolean(res.enabled),
            discordWebhookUrl: res.discordWebhookUrl || '',
            discordAdminRoleId: res.discordAdminRoleId || '',
            botName: res.botName || 'OrbitalSMP Modl',
            avatarUrl: res.avatarUrl || '',
            notifications: {
              newTickets: Boolean(res.notifications?.newTickets ?? true),
              newPunishments: Boolean(res.notifications?.newPunishments ?? true),
              auditLogs: Boolean(res.notifications?.auditLogs ?? false),
            },
          });
        }
      })
      .catch(() => {});
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      await apiFetch('/v1/panel/settings/webhooks', {
        method: 'PATCH',
        body: ws,
      });
      toast({ title: 'Discord webhook settings saved' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      await apiFetch('/v1/panel/settings/webhooks', { method: 'PATCH', body: ws });
      await apiFetch('/v1/panel/settings/webhooks/test', { method: 'POST', body: {} });
      toast({ title: 'Discord test embed delivered!' });
    } catch (err: any) {
      toast({ title: 'Webhook test failed', description: err?.message, tone: 'error' });
    } finally {
      setTesting(false);
    }
  };

  return (
    <GlassPanel className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <Webhook className="h-4 w-4 text-indigo-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Discord Staff Notifications Webhook
            </h3>
            <p className="text-xs text-[#6c7486]">
              Stream real-time embeds for incoming /report tickets, sanctions, and audit events
            </p>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-white cursor-pointer">
          <input
            type="checkbox"
            checked={ws.enabled}
            onChange={(e) => setWs({ ...ws, enabled: e.target.checked })}
            className="h-4 w-4 accent-indigo-500"
          />
          <span>Webhook Active</span>
        </label>
      </div>

      <div className="space-y-3 text-xs">
        <div>
          <label className="block text-[#a1a8b8] mb-1">Discord Webhook URL</label>
          <input
            type="url"
            value={ws.discordWebhookUrl}
            onChange={(e) => setWs({ ...ws, discordWebhookUrl: e.target.value })}
            placeholder="https://discord.com/api/webhooks/..."
            className="w-full rounded-xl glass-input px-3.5 py-2 font-mono text-xs"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[#a1a8b8] mb-1">Bot Display Name</label>
            <input
              type="text"
              value={ws.botName}
              onChange={(e) => setWs({ ...ws, botName: e.target.value })}
              className="w-full rounded-xl glass-input px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-[#a1a8b8] mb-1">
              Ping Staff Role ID (optional)
            </label>
            <input
              type="text"
              value={ws.discordAdminRoleId}
              onChange={(e) =>
                setWs({ ...ws, discordAdminRoleId: e.target.value })
              }
              placeholder="123456789012345678"
              className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-[#a1a8b8] mb-1">Bot Avatar URL</label>
            <input
              type="url"
              value={ws.avatarUrl}
              onChange={(e) => setWs({ ...ws, avatarUrl: e.target.value })}
              placeholder="https://..."
              className="w-full rounded-xl glass-input px-3 py-2 font-mono text-xs"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
          {[
            { key: 'newTickets' as const, label: 'New Reports & Tickets' },
            { key: 'newPunishments' as const, label: 'New Bans & Mutes' },
            { key: 'auditLogs' as const, label: 'Staff Audit Events' },
          ].map((ev) => (
            <label
              key={ev.key}
              className="flex items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.025] p-3 cursor-pointer"
            >
              <span className="font-medium text-white">{ev.label}</span>
              <input
                type="checkbox"
                checked={ws.notifications[ev.key]}
                onChange={(e) =>
                  setWs({
                    ...ws,
                    notifications: {
                      ...ws.notifications,
                      [ev.key]: e.target.checked,
                    },
                  })
                }
                className="accent-indigo-500"
              />
            </label>
          ))}
        </div>
      </div>

      <div className="flex items-center gap-2 pt-1">
        <PillButton
          variant="primary"
          size="sm"
          loading={saving}
          icon={<Save className="h-3.5 w-3.5" />}
          onClick={handleSave}
        >
          Save Webhook
        </PillButton>
        <PillButton
          variant="ghost"
          size="sm"
          loading={testing}
          disabled={!ws.discordWebhookUrl}
          icon={<Send className="h-3.5 w-3.5" />}
          onClick={handleTest}
        >
          Send Test Embed
        </PillButton>
      </div>
    </GlassPanel>
  );
}

/* ============================================================================
   3. KNOWLEDGEBASE & DATA MIGRATION TAB
   ============================================================================ */
export function KnowledgebaseSettingsTab() {
  const { toast } = useWorkstation();
  const [cats, setCats] = useState<any[]>([]);
  const [catName, setCatName] = useState('');
  const [artCatId, setArtCatId] = useState('');
  const [artTitle, setArtTitle] = useState('');
  const [artContent, setArtContent] = useState('');

  const [hpCards, setHpCards] = useState<any[]>([]);
  const [cardTitle, setCardTitle] = useState('');
  const [cardDesc, setCardDesc] = useState('');
  const [cardUrl, setCardUrl] = useState('');
  const [cardBtn, setCardBtn] = useState('Open Link');

  const [migStatus, setMigStatus] = useState<any | null>(null);
  const [startingMig, setStartingMig] = useState(false);

  const loadHpCards = () => {
    apiFetch<any>('/v1/panel/homepage-cards')
      .then((r) => setHpCards(Array.isArray(r?.cards) ? r.cards : []))
      .catch(() => {});
  };

  const loadKb = () => {
    apiFetch<any>('/v1/panel/knowledgebase/categories')
      .then((r) => {
        const list = Array.isArray(r?.categories) ? r.categories : [];
        setCats(list);
        if (!artCatId && list[0]?.id) setArtCatId(list[0].id);
      })
      .catch(() => {});
  };

  useEffect(() => {
    loadKb();
    loadHpCards();
    apiFetch<any>('/v1/panel/migration/status')
      .then(setMigStatus)
      .catch(() => {});
  }, []);

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    try {
      await apiFetch('/v1/panel/knowledgebase/categories', {
        method: 'POST',
        body: { name: catName.trim() },
      });
      setCatName('');
      toast({ title: 'Rule category created' });
      loadKb();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, tone: 'error' });
    }
  };

  const handleAddArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!artCatId || !artTitle.trim() || !artContent.trim()) return;
    try {
      await apiFetch(`/v1/panel/knowledgebase/categories/${artCatId}/articles`, {
        method: 'POST',
        body: {
          title: artTitle.trim(),
          content: artContent.trim(),
          isVisible: true,
        },
      });
      setArtTitle('');
      setArtContent('');
      toast({ title: 'Article published to Public Portal' });
      loadKb();
    } catch (err: any) {
      toast({ title: 'Failed', description: err?.message, tone: 'error' });
    }
  };

  const handleStartMigration = async () => {
    setStartingMig(true);
    try {
      await apiFetch('/v1/panel/migration/start', {
        method: 'POST',
        body: { migrationType: 'litebans' },
      });
      toast({ title: 'LiteBans migration task queued for plugin' });
      const st = await apiFetch<any>('/v1/panel/migration/status');
      setMigStatus(st);
    } catch (err: any) {
      toast({ title: 'Migration failed', description: err?.message, tone: 'error' });
    } finally {
      setStartingMig(false);
    }
  };

  return (
    <div className="space-y-5">
      <GlassPanel className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <BookOpen className="h-4 w-4 text-indigo-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Public Rules & Knowledgebase Articles
            </h3>
            <p className="text-xs text-[#6c7486]">
              Published articles appear automatically on the /portal Rules & Guides tab
            </p>
          </div>
        </div>

        <form onSubmit={handleAddCategory} className="flex gap-2">
          <input
            type="text"
            value={catName}
            onChange={(e) => setCatName(e.target.value)}
            placeholder="New category (e.g. Server Rules, Appeal FAQ)…"
            className="flex-1 rounded-xl glass-input px-3.5 py-2 text-xs"
          />
          <PillButton type="submit" variant="ghost" size="sm">
            Add Category
          </PillButton>
        </form>

        {cats.length > 0 && (
          <form onSubmit={handleAddArticle} className="space-y-2.5 pt-2 border-t border-white/[0.07]">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <select
                value={artCatId}
                onChange={(e) => setArtCatId(e.target.value)}
                className="rounded-xl glass-input px-3 py-2 text-xs bg-[#12161f]"
              >
                {cats.map((c) => (
                  <option key={c.id} value={c.id}>
                    Category: {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={artTitle}
                onChange={(e) => setArtTitle(e.target.value)}
                placeholder="Article title…"
                className="rounded-xl glass-input px-3 py-2 text-xs"
              />
            </div>
            <textarea
              rows={3}
              value={artContent}
              onChange={(e) => setArtContent(e.target.value)}
              placeholder="Rule details or player guide…"
              className="w-full rounded-xl glass-input px-3 py-2 text-xs"
            />
            <PillButton type="submit" variant="primary" size="sm">
              Publish Article
            </PillButton>
          </form>
        )}

        <div className="space-y-2">
          {cats.map((c) => (
            <div
              key={c.id}
              className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 text-xs space-y-1.5"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">{c.name}</span>
                <button
                  type="button"
                  onClick={() =>
                    apiFetch(`/v1/panel/knowledgebase/categories/${c.id}`, {
                      method: 'DELETE',
                    }).then(loadKb)
                  }
                  className="text-[#6c7486] hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
              {(c.articles || []).map((a: any) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between rounded-lg bg-black/25 px-2.5 py-1.5"
                >
                  <span className="text-[#d6dbe6]">{a.title}</span>
                  <button
                    type="button"
                    onClick={() =>
                      apiFetch(
                        `/v1/panel/knowledgebase/categories/${c.id}/articles/${a.id}`,
                        { method: 'DELETE' },
                      ).then(loadKb)
                    }
                    className="text-[#6c7486] hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          ))}
        </div>
      </GlassPanel>

      {/* Portal Homepage Quick Cards CRUD */}
      <GlassPanel className="p-5 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-white">
            Public Portal Quick-Link Cards
          </h3>
          <p className="text-xs text-[#6c7486]">
            Highlight Discord, Store, Wiki, or Appeal Guidelines at the top of /portal
          </p>
        </div>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!cardTitle.trim()) return;
            try {
              await apiFetch('/v1/panel/homepage-cards', {
                method: 'POST',
                body: {
                  title: cardTitle.trim(),
                  description: cardDesc.trim(),
                  actionType: 'link',
                  actionUrl: cardUrl.trim() || '/portal',
                  actionButtonText: cardBtn.trim() || 'Open',
                  isEnabled: true,
                },
              });
              setCardTitle('');
              setCardDesc('');
              setCardUrl('');
              toast({ title: 'Portal quick card added' });
              loadHpCards();
            } catch (err: any) {
              toast({ title: 'Could not create card', description: err?.message, tone: 'error' });
            }
          }}
          className="grid grid-cols-1 sm:grid-cols-4 gap-2.5"
        >
          <input
            type="text"
            value={cardTitle}
            onChange={(e) => setCardTitle(e.target.value)}
            placeholder="Card title (e.g. Orbital Discord)…"
            className="rounded-xl glass-input px-3 py-2 text-xs"
          />
          <input
            type="text"
            value={cardDesc}
            onChange={(e) => setCardDesc(e.target.value)}
            placeholder="Short description…"
            className="rounded-xl glass-input px-3 py-2 text-xs"
          />
          <input
            type="text"
            value={cardUrl}
            onChange={(e) => setCardUrl(e.target.value)}
            placeholder="https://discord.gg/..."
            className="rounded-xl glass-input px-3 py-2 font-mono text-xs"
          />
          <div className="flex gap-2">
            <input
              type="text"
              value={cardBtn}
              onChange={(e) => setCardBtn(e.target.value)}
              placeholder="CTA label"
              className="w-24 rounded-xl glass-input px-2.5 py-2 text-xs"
            />
            <PillButton type="submit" variant="primary" size="sm">
              Add Card
            </PillButton>
          </div>
        </form>

        {hpCards.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {hpCards.map((c: any) => (
              <div
                key={c.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-white truncate">{c.title}</div>
                  <div className="font-mono text-[10px] text-[#6c7486] truncate">
                    {c.actionUrl}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    apiFetch(`/v1/panel/homepage-cards/${c.id}`, {
                      method: 'DELETE',
                    }).then(loadHpCards)
                  }
                  className="text-[#6c7486] hover:text-red-400 cursor-pointer shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </GlassPanel>

      {/* LiteBans Migration Card */}
      <GlassPanel className="p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <Database className="h-4 w-4 text-amber-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              LiteBans Historical Data Migration
            </h3>
            <p className="text-xs text-[#6c7486]">
              Import existing bans, mutes, warnings, and IP histories directly from LiteBans via modl-plugin-lite
            </p>
            {migStatus?.currentMigration && (
              <p className="mt-1 font-mono text-[11px] text-indigo-300">
                Status: {migStatus.currentMigration.status}
              </p>
            )}
          </div>
        </div>
        <PillButton
          variant="amber"
          size="sm"
          loading={startingMig}
          onClick={handleStartMigration}
        >
          Start LiteBans Import
        </PillButton>
      </GlassPanel>
    </div>
  );
}

/* ============================================================================
   4. SERVER CONNECTION, PLUGIN API KEY & DOMAIN TAB
   ============================================================================ */
export function ServerConnectionTab() {
  const { refreshAuth, toast } = useWorkstation();

  const [displayName, setDisplayName] = useState('OrbitalSMP');
  const [defaultLang, setDefaultLang] = useState('en');
  const [genVer, setGenVer] = useState(0);
  const [savingGen, setSavingGen] = useState(false);

  const [keyExists, setKeyExists] = useState(false);
  const [revealedKey, setRevealedKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);

  const [customDomain, setCustomDomain] = useState('');
  const [domainStatus, setDomainStatus] = useState<string>('');

  useEffect(() => {
    apiFetch<any>('/v1/panel/settings/general')
      .then((r) => {
        const d = r?.data || r;
        if (d?.serverDisplayName) setDisplayName(d.serverDisplayName);
        if (d?.defaultLanguage) setDefaultLang(d.defaultLanguage);
        if (r?.meta?.version) setGenVer(Number(r.meta.version));
      })
      .catch(() => {});

    apiFetch<any>('/v1/panel/settings/api-keys/panel/exists')
      .then((r) => setKeyExists(Boolean(r?.exists)))
      .catch(() => {});

    apiFetch<any>('/v1/panel/settings/domain')
      .then((r) => {
        if (r?.customDomain) setCustomDomain(r.customDomain);
        if (r?.status?.status) setDomainStatus(r.status.status);
      })
      .catch(() => {});
  }, []);

  const handleSaveGeneral = async () => {
    setSavingGen(true);
    try {
      const res = await apiFetch<any>('/v1/panel/settings/general', {
        method: 'PATCH',
        body: {
          expectedVersion: genVer,
          serverDisplayName: displayName.trim(),
          defaultLanguage: defaultLang,
        },
      });
      if (res?.meta?.version) setGenVer(Number(res.meta.version));
      await refreshAuth();
      toast({ title: 'Server display settings updated' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, tone: 'error' });
    } finally {
      setSavingGen(false);
    }
  };

  const handleRevealKey = async () => {
    if (showKey) {
      setShowKey(false);
      return;
    }
    try {
      const res = await apiFetch<any>('/v1/panel/settings/api-keys/panel/reveal');
      if (res?.apiKey) {
        setRevealedKey(res.apiKey);
        setShowKey(true);
      }
    } catch (err: any) {
      toast({ title: 'Could not reveal API key', description: err?.message, tone: 'error' });
    }
  };

  const handleGenerateKey = async () => {
    setKeyBusy(true);
    try {
      const res = await apiFetch<any>(
        '/v1/panel/settings/api-keys/panel/generate',
        { method: 'POST' },
      );
      if (res?.apiKey) {
        setRevealedKey(res.apiKey);
        setKeyExists(true);
        setShowKey(true);
        toast({ title: 'Generated new Minecraft Plugin API Key' });
      }
    } catch (err: any) {
      toast({ title: 'Failed to generate key', description: err?.message, tone: 'error' });
    } finally {
      setKeyBusy(false);
    }
  };

  const handleCopyKey = async () => {
    let key = revealedKey;
    if (!key) {
      try {
        const res = await apiFetch<any>('/v1/panel/settings/api-keys/panel/reveal');
        key = res?.apiKey || '';
        setRevealedKey(key);
      } catch {
        return;
      }
    }
    if (key) {
      navigator.clipboard.writeText(key);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast({ title: 'API key copied to clipboard' });
    }
  };

  const handleSaveDomain = async () => {
    try {
      const res = await apiFetch<any>('/v1/panel/settings/domain', {
        method: 'POST',
        body: { customDomain: customDomain.trim() },
      });
      setDomainStatus(res?.status?.status || 'active');
      toast({ title: 'Domain override updated' });
    } catch (err: any) {
      toast({ title: 'Domain update failed', description: err?.message, tone: 'error' });
    }
  };

  const originUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://mod.orbitalsmp.com';

  return (
    <div className="space-y-5">
      {/* Network Identity */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Server className="h-4 w-4 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Network Identity & Display
              </h3>
              <p className="text-xs text-[#6c7486]">
                Displayed across the workstation rail, login screen, and public appeal portal
              </p>
            </div>
          </div>
          <PillButton
            variant="primary"
            size="sm"
            loading={savingGen}
            icon={<Save className="h-3.5 w-3.5" />}
            onClick={handleSaveGeneral}
          >
            Save
          </PillButton>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
          <div>
            <label className="block text-[#a1a8b8] mb-1">Server Display Name</label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-[#a1a8b8] mb-1">Default Locale</label>
            <select
              value={defaultLang}
              onChange={(e) => setDefaultLang(e.target.value)}
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs bg-[#12161f]"
            >
              <option value="en">English (en)</option>
              <option value="de">Deutsch (de)</option>
              <option value="fr">Français (fr)</option>
              <option value="es">Español (es)</option>
            </select>
          </div>
        </div>
      </GlassPanel>

      {/* Minecraft Plugin API Key + modl-plugin-lite config.yml */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <KeyRound className="h-4 w-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Minecraft Plugin Connection (modl-plugin-lite)
              </h3>
              <p className="text-xs text-[#6c7486]">
                Used by Purpur / Paper / Velocity servers to authenticate /v2/minecraft/*, /v3/minecraft/*, and /v1/realtime/ws
              </p>
            </div>
          </div>
          <StatusPill tone={keyExists ? 'emerald' : 'amber'} dot>
            {keyExists ? 'API Key Active' : 'No Key Generated'}
          </StatusPill>
        </div>

        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-[#090c10] px-4 py-3">
          <code className="flex-1 font-mono text-xs text-emerald-300 break-all">
            {!keyExists
              ? 'Click Generate Key to provision X-API-Key'
              : showKey && revealedKey
                ? revealedKey
                : 'modl_live_••••••••••••••••••••••••••••••••'}
          </code>
          {keyExists && (
            <>
              <PillButton
                variant="ghost"
                size="xs"
                icon={
                  showKey ? (
                    <EyeOff className="h-3.5 w-3.5" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )
                }
                onClick={handleRevealKey}
              >
                {showKey ? 'Hide' : 'Reveal'}
              </PillButton>
              <PillButton
                variant="ghost"
                size="xs"
                icon={
                  copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )
                }
                onClick={handleCopyKey}
              >
                {copied ? 'Copied' : 'Copy'}
              </PillButton>
            </>
          )}
          <PillButton
            variant={keyExists ? 'amber' : 'primary'}
            size="xs"
            loading={keyBusy}
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={handleGenerateKey}
          >
            {keyExists ? 'Rotate Key' : 'Generate Key'}
          </PillButton>
        </div>

        <div className="rounded-xl border border-white/[0.07] bg-[#090c10] p-3.5 font-mono text-[11px] text-[#a1a8b8] space-y-1">
          <div className="text-[10px] uppercase text-[#6c7486]">
            plugins/Modl/config.yml
          </div>
          <pre className="overflow-x-auto text-indigo-200">{`api-key: "${showKey && revealedKey ? revealedKey : '<PASTE_API_KEY>'}"
backend-url: "${originUrl}"
realtime-enabled: true`}</pre>
        </div>
      </GlassPanel>

      {/* Custom Domain */}
      <GlassPanel className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-blue-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Self-Hosted Panel Domain
              </h3>
              <p className="text-xs text-[#6c7486]">
                Configure your reverse-proxy / Cloudflare hostname (no cloud paywall)
              </p>
            </div>
          </div>
          {domainStatus && <StatusPill tone="emerald">{domainStatus}</StatusPill>}
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={customDomain}
            onChange={(e) => setCustomDomain(e.target.value)}
            placeholder="mod.orbitalsmp.com"
            className="flex-1 rounded-xl glass-input px-3.5 py-2 font-mono text-xs"
          />
          <PillButton variant="primary" size="sm" onClick={handleSaveDomain}>
            Save Domain
          </PillButton>
        </div>
      </GlassPanel>
    </div>
  );
}

/* ============================================================================
   5. ACCOUNT, PASSWORD, PASSKEYS & SESSIONS TAB
   ============================================================================ */
export function AccountSecurityTab() {
  const { user, refreshAuth, logout, toast } = useWorkstation();

  const [displayName, setDisplayName] = useState(user?.username || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [hasPassword, setHasPassword] = useState(false);
  const [savingPw, setSavingPw] = useState(false);

  const [passkeys, setPasskeys] = useState<any[]>([]);
  const [passkeyName, setPasskeyName] = useState('');
  const [addingPasskey, setAddingPasskey] = useState(false);

  const [sessions, setSessions] = useState<any[]>([]);

  const loadSecurity = () => {
    apiFetch<any>('/v1/panel/auth/security-status')
      .then((r) => setHasPassword(Boolean(r?.hasPassword)))
      .catch(() => {});
    apiFetch<any>('/v1/panel/auth/webauthn/credentials')
      .then((r) => setPasskeys(Array.isArray(r?.credentials) ? r.credentials : []))
      .catch(() => {});
    apiFetch<any>('/v1/panel/auth/sessions')
      .then((r) => setSessions(Array.isArray(r?.sessions) ? r.sessions : []))
      .catch(() => {});
  };

  useEffect(() => {
    setDisplayName(user?.username || '');
    loadSecurity();
  }, [user?.username]);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch('/v1/panel/auth/profile', {
        method: 'PATCH',
        body: { username: displayName.trim() },
      });
      await refreshAuth();
      toast({ title: 'Display profile updated' });
    } catch (err: any) {
      toast({ title: 'Update failed', description: err?.message, tone: 'error' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPw(true);
    try {
      await apiFetch('/v1/panel/auth/password', {
        method: 'POST',
        body: {
          currentPassword: currentPassword || undefined,
          newPassword,
        },
      });
      setCurrentPassword('');
      setNewPassword('');
      toast({ title: 'Account password updated' });
      loadSecurity();
    } catch (err: any) {
      toast({ title: 'Password update failed', description: err?.message, tone: 'error' });
    } finally {
      setSavingPw(false);
    }
  };

  const handleRegisterPasskey = async () => {
    setAddingPasskey(true);
    try {
      const start = await apiFetch<any>('/v1/panel/auth/webauthn/register/options', {
        method: 'POST',
      });
      const credential = await performPasskeyRegistration(start.options);
      await apiFetch('/v1/panel/auth/webauthn/register/verify', {
        method: 'POST',
        body: {
          challengeId: start.challengeId,
          name: passkeyName.trim() || 'Workstation Passkey',
          credential,
        },
      });
      setPasskeyName('');
      toast({ title: 'Passkey registered!' });
      loadSecurity();
    } catch (err: any) {
      toast({ title: 'Passkey setup cancelled or failed', description: err?.message, tone: 'error' });
    } finally {
      setAddingPasskey(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Profile Identity */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <McAvatar
              uuid={user?.minecraftUuid}
              username={user?.minecraftUsername || user?.username}
              size={44}
            />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {user?.username}
                </h3>
                <StatusPill tone="indigo">{user?.role}</StatusPill>
              </div>
              <div className="font-mono text-xs text-[#6c7486]">{user?.email}</div>
              {user?.minecraftUsername && (
                <div className="mt-0.5 font-mono text-[11px] text-emerald-400">
                  Linked MC: {user.minecraftUsername}
                </div>
              )}
            </div>
          </div>

          <PillButton variant="danger" size="xs" onClick={logout}>
            Sign Out
          </PillButton>
        </div>

        <form onSubmit={handleSaveProfile} className="flex gap-2 max-w-md">
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Panel display handle…"
            className="flex-1 rounded-xl glass-input px-3.5 py-2 text-xs"
          />
          <PillButton
            type="submit"
            variant="primary"
            size="sm"
            loading={savingProfile}
          >
            Update Name
          </PillButton>
        </form>
      </GlassPanel>

      {/* Password & Passkeys Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GlassPanel className="p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-indigo-400" />
              <h3 className="text-sm font-semibold text-white">
                Workstation Password
              </h3>
            </div>
            <StatusPill tone={hasPassword ? 'emerald' : 'amber'}>
              {hasPassword ? 'Password Set' : 'Not Set'}
            </StatusPill>
          </div>

          <form onSubmit={handleSavePassword} className="space-y-3 text-xs">
            {hasPassword && (
              <div>
                <label className="block text-[#a1a8b8] mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full rounded-xl glass-input px-3 py-2 text-xs"
                />
              </div>
            )}
            <div>
              <label className="block text-[#a1a8b8] mb-1">
                New Password (min 8 characters)
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="••••••••••••"
                className="w-full rounded-xl glass-input px-3 py-2 text-xs"
              />
            </div>
            <PillButton
              type="submit"
              variant="primary"
              size="sm"
              loading={savingPw}
            >
              {hasPassword ? 'Update Password' : 'Set Password'}
            </PillButton>
          </form>
        </GlassPanel>

        <GlassPanel className="p-5 space-y-3.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Fingerprint className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                Hardware & Biometric Passkeys ({passkeys.length})
              </h3>
            </div>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={passkeyName}
              onChange={(e) => setPasskeyName(e.target.value)}
              placeholder="Label (e.g. MacBook Touch ID)"
              className="flex-1 rounded-xl glass-input px-3 py-2 text-xs"
            />
            <PillButton
              variant="indigo"
              size="sm"
              loading={addingPasskey}
              icon={<Plus className="h-3.5 w-3.5" />}
              onClick={handleRegisterPasskey}
            >
              Add Passkey
            </PillButton>
          </div>

          <div className="space-y-2">
            {passkeys.map((pk) => (
              <div
                key={pk.id}
                className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2 text-xs"
              >
                <div>
                  <div className="font-medium text-white">{pk.name}</div>
                  <div className="font-mono text-[10px] text-[#6c7486]">
                    Added {formatTimestamp(pk.createdAt)}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    apiFetch(`/v1/panel/auth/webauthn/credentials/${pk.id}`, {
                      method: 'DELETE',
                    }).then(loadSecurity)
                  }
                  className="text-[#6c7486] hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {passkeys.length === 0 && (
              <p className="text-xs text-[#6c7486]">
                Register a Touch ID, Windows Hello, or YubiKey passkey for instant 1-tap login.
              </p>
            )}
          </div>
        </GlassPanel>
      </div>

      {/* Active Sessions */}
      <GlassPanel className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">
            Active Browser Sessions ({sessions.length})
          </h3>
          {sessions.length > 1 && (
            <PillButton
              variant="ghost"
              size="xs"
              onClick={() =>
                apiFetch('/v1/panel/auth/sessions', { method: 'DELETE' }).then(
                  logout,
                )
              }
            >
              Revoke All Sessions
            </PillButton>
          )}
        </div>
        <div className="space-y-2">
          {sessions.map((s) => (
            <div
              key={s.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3.5 py-2.5 text-xs"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="truncate font-medium text-white">
                    {s.userAgent?.slice(0, 64) || 'Browser Session'}
                  </span>
                  {s.isCurrent && <StatusPill tone="emerald">Current</StatusPill>}
                </div>
                <div className="font-mono text-[10px] text-[#6c7486]">
                  IP: {s.ipAddress || 'local'} · {formatTimestamp(s.createdAt)}
                </div>
              </div>
              {!s.isCurrent && (
                <button
                  type="button"
                  onClick={() =>
                    apiFetch(
                      `/v1/panel/auth/sessions/${encodeURIComponent(s.id)}`,
                      { method: 'DELETE' },
                    ).then(loadSecurity)
                  }
                  className="text-[#6c7486] hover:text-red-400 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </GlassPanel>
    </div>
  );
}
