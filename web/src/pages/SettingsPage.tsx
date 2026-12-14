import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BookOpen,
  Bot,
  Gavel,
  Inbox,
  KeyRound,
  Lock,
  Users,
  Webhook,
} from 'lucide-react';
import { GlassPanel } from '../components/ui/Primitives';
import { PunishmentSettingsTab } from '../components/settings/PunishmentSettingsTab';
import { AISettingsTab } from '../components/settings/AISettingsTab';
import { StaffRolesSettingsTab } from '../components/settings/StaffRolesSettingsTab';
import {
  AccountSecurityTab,
  KnowledgebaseSettingsTab,
  ServerConnectionTab,
  TicketsSettingsTab,
  WebhooksSettingsTab,
} from '../components/settings/WorkspaceSettingsTabs';

type SettingsSection =
  | 'punishments'
  | 'ai'
  | 'staff'
  | 'tickets'
  | 'webhooks'
  | 'knowledgebase'
  | 'server'
  | 'account';

const SECTIONS: Array<{
  id: SettingsSection;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: 'punishments',
    label: 'Punishments & /punish GUI',
    desc: '18 OrbitalSMP types, 3×3 matrix & thresholds',
    icon: Gavel,
  },
  {
    id: 'ai',
    label: 'AI Moderation & Keys',
    desc: 'Gemini / OpenAI provider, prompts & test',
    icon: Bot,
  },
  {
    id: 'staff',
    label: 'Staff, Roles & MC Link',
    desc: 'Roster, invites, permissions & Super Admin MC link',
    icon: Users,
  },
  {
    id: 'tickets',
    label: 'Tickets & Quick Macros',
    desc: 'Labels & 1-click response macros',
    icon: Inbox,
  },
  {
    id: 'webhooks',
    label: 'Discord Webhooks',
    desc: 'Real-time report & sanction embeds',
    icon: Webhook,
  },
  {
    id: 'knowledgebase',
    label: 'Rules & Migration',
    desc: 'Public portal rules & LiteBans import',
    icon: BookOpen,
  },
  {
    id: 'server',
    label: 'Plugin API Key & Domain',
    desc: 'X-API-Key, config.yml & panel domain',
    icon: KeyRound,
  },
  {
    id: 'account',
    label: 'Account & Passkeys',
    desc: 'Profile, password, WebAuthn & sessions',
    icon: Lock,
  },
];

export function SettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const initial = (searchParams.get('tab') as SettingsSection) || 'punishments';
  const [active, setActive] = useState<SettingsSection>(
    SECTIONS.some((s) => s.id === initial) ? initial : 'punishments',
  );

  useEffect(() => {
    const p = searchParams.get('tab') as SettingsSection | null;
    if (p && SECTIONS.some((s) => s.id === p)) {
      setActive(p);
    }
  }, [searchParams]);

  const selectSection = (id: SettingsSection) => {
    setActive(id);
    setSearchParams({ tab: id });
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[248px_1fr] gap-4 animate-panel-in">
      {/* Left Floating Settings Sub-Rail */}
      <GlassPanel className="p-2.5 h-fit space-y-1">
        {SECTIONS.map((sec) => {
          const Icon = sec.icon;
          const selected = active === sec.id;
          return (
            <button
              key={sec.id}
              type="button"
              onClick={() => selectSection(sec.id)}
              className={`w-full flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-left transition-all cursor-pointer ${
                selected
                  ? 'bg-white/[0.085] border border-white/[0.13] text-white'
                  : 'border border-transparent text-[#a1a8b8] hover:bg-white/[0.035] hover:text-white'
              }`}
            >
              <Icon
                className={`h-4 w-4 mt-0.5 shrink-0 ${
                  selected ? 'text-indigo-300' : 'text-[#6c7486]'
                }`}
              />
              <div className="min-w-0">
                <div className="truncate text-xs font-semibold">{sec.label}</div>
                <div className="truncate text-[10px] text-[#6c7486]">
                  {sec.desc}
                </div>
              </div>
            </button>
          );
        })}
      </GlassPanel>

      {/* Active Settings Pane */}
      <div className="min-w-0">
        {active === 'punishments' && <PunishmentSettingsTab />}
        {active === 'ai' && <AISettingsTab />}
        {active === 'staff' && <StaffRolesSettingsTab />}
        {active === 'tickets' && <TicketsSettingsTab />}
        {active === 'webhooks' && <WebhooksSettingsTab />}
        {active === 'knowledgebase' && <KnowledgebaseSettingsTab />}
        {active === 'server' && <ServerConnectionTab />}
        {active === 'account' && <AccountSecurityTab />}
      </div>
    </div>
  );
}
