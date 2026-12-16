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
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'punishments', label: 'Punishments & GUI', icon: Gavel },
  { id: 'ai', label: 'AI Moderation', icon: Bot },
  { id: 'staff', label: 'Staff & Roles', icon: Users },
  { id: 'tickets', label: 'Tickets & Macros', icon: Inbox },
  { id: 'webhooks', label: 'Discord Webhooks', icon: Webhook },
  { id: 'knowledgebase', label: 'Rules & Import', icon: BookOpen },
  { id: 'server', label: 'Plugin & Domain', icon: KeyRound },
  { id: 'account', label: 'Account & Security', icon: Lock },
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
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[196px_minmax(0,1fr)] gap-6 animate-panel-in">
      {/* Slim Borderless Desktop Settings Sub-Navigation (Liner Calm Matte Rail) */}
      <nav aria-label="Settings sections" className="flex overflow-x-auto lg:block h-fit lg:space-y-0.5 gap-1 pb-1 lg:sticky lg:top-0">
        <div className="hidden lg:block px-2.5 pb-2 text-[10.5px] font-medium uppercase tracking-[0.08em] text-[#8993a8]">
          Workspace Settings
        </div>
        {SECTIONS.map((sec) => {
          const Icon = sec.icon;
          const selected = active === sec.id;
          return (
            <button
              key={sec.id} aria-current={selected ? 'page' : undefined}
              type="button"
              onClick={() => selectSection(sec.id)}
              className={`relative shrink-0 lg:w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition-colors cursor-pointer ${
                selected
                  ? 'bg-white/[0.065] text-white'
                  : 'text-[#8e96a8] hover:bg-white/[0.03] hover:text-[#e6e9ef]'
              }`}
            >
              {selected && (
                <span className="absolute left-0 top-1.5 bottom-1.5 w-[2px] rounded-full bg-indigo-400" />
              )}
              <Icon
                className={`h-3.5 w-3.5 shrink-0 ${
                  selected ? 'text-indigo-300' : 'text-[#8993a8]'
                }`}
              />
              <span className="truncate">{sec.label}</span>
            </button>
          );
        })}
      </nav>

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
