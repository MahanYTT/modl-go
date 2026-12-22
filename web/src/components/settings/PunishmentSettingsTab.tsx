import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Edit3,
  Gamepad2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useWorkstation } from '../../lib/context';
import type { DurationDetail, PunishmentDurations, PunishmentType } from '../../lib/types';
import { GlassCheckbox, GlassSelect } from '../ui/Controls';
import { PillButton } from '../ui/PillButton';
import { GlassPanel, McAvatar, Modal, StatusPill } from '../ui/Primitives';

const DURATION_TYPE_OPTIONS = [
  { value: 'mute', label: 'mute' },
  { value: 'permanent_mute', label: 'permanent_mute' },
  { value: 'ban', label: 'ban' },
  { value: 'permanent_ban', label: 'permanent_ban' },
  { value: 'kick', label: 'kick' },
  { value: 'warn', label: 'warn' },
  { value: 'blacklist', label: 'blacklist' },
];

const DURATION_UNIT_OPTIONS = [
  { value: 'minutes', label: 'min' },
  { value: 'hours', label: 'hrs' },
  { value: 'days', label: 'days' },
];

const CATEGORY_EDITABLE_OPTIONS = [
  { value: 'Social', label: 'Social' },
  { value: 'Gameplay', label: 'Gameplay' },
];

const CATEGORY_ADMIN_OPTIONS = [
  { value: 'Administrative', label: 'Administrative' },
];

function defaultMatrix(isBan: boolean): PunishmentDurations {
  const t = isBan ? 'ban' : 'mute';
  return {
    low: {
      first: { value: isBan ? 1 : 2, unit: isBan ? 'days' : 'hours', type: t },
      medium: { value: isBan ? 3 : 6, unit: isBan ? 'days' : 'hours', type: t },
      habitual: { value: isBan ? 7 : 1, unit: 'days', type: t },
    },
    regular: {
      first: { value: isBan ? 7 : 1, unit: 'days', type: t },
      medium: { value: isBan ? 14 : 3, unit: 'days', type: t },
      habitual: { value: isBan ? 30 : 7, unit: 'days', type: t },
    },
    severe: {
      first: { value: isBan ? 30 : 7, unit: 'days', type: t },
      medium: {
        value: isBan ? 90 : 30,
        unit: 'days',
        type: t,
      },
      habitual: {
        value: 0,
        unit: 'days',
        type: isBan ? 'permanent_ban' : 'permanent_mute',
      },
    },
  };
}

export function PunishmentSettingsTab() {
  const { punishmentTypes, refreshPunishmentTypes, toast } = useWorkstation();

  const [confirmType, setConfirmType] = useState<PunishmentType | 'reset' | null>(null);
  // Offender thresholds state
  const [thresholds, setThresholds] = useState({
    social: { medium: 10, habitual: 25, pointExpiryMonths: 6 },
    gameplay: { medium: 15, habitual: 35, pointExpiryMonths: 12 },
  });
  const [threshVersion, setThreshVersion] = useState<number>(0);
  const [savingThresh, setSavingThresh] = useState(false);

  // Punishment Type Editor Modal
  const [editing, setEditing] = useState<PunishmentType | null>(null);
  const [isCreating, setIsCreating] = useState(false);
  const [savingType, setSavingType] = useState(false);
  const [showGuiPreview, setShowGuiPreview] = useState(true);

  useEffect(() => {
    apiFetch<any>('/v1/panel/settings/status-thresholds')
      .then((res) => {
        const d = res?.data || res;
        if (d?.social && d?.gameplay) {
          setThresholds({
            social: {
              medium: Number(d.social.medium || 10),
              habitual: Number(d.social.habitual || 25),
              pointExpiryMonths: Number(d.social.pointExpiryMonths || 6),
            },
            gameplay: {
              medium: Number(d.gameplay.medium || 15),
              habitual: Number(d.gameplay.habitual || 35),
              pointExpiryMonths: Number(d.gameplay.pointExpiryMonths || 12),
            },
          });
        }
        if (res?._meta?.version) {
          setThreshVersion(Number(res._meta.version));
        }
      })
      .catch(() => {});
  }, []);

  const grouped = useMemo(() => {
    const admin = punishmentTypes
      .filter((t) => t.category === 'Administrative' || t.ordinal <= 5)
      .sort((a, b) => a.ordinal - b.ordinal);
    const social = punishmentTypes
      .filter((t) => t.category === 'Social' && t.ordinal > 5)
      .sort((a, b) => a.ordinal - b.ordinal);
    const gameplay = punishmentTypes
      .filter((t) => t.category === 'Gameplay' && t.ordinal > 5)
      .sort((a, b) => a.ordinal - b.ordinal);
    return { admin, social, gameplay };
  }, [punishmentTypes]);

  const handleSaveThresholds = async () => {
    setSavingThresh(true);
    try {
      const res = await apiFetch<any>('/v1/panel/settings/status-thresholds', {
        method: 'PATCH',
        body: {
          expectedVersion: threshVersion,
          settings: thresholds,
        },
      });
      if (res?._meta?.version) setThreshVersion(Number(res._meta.version));
      toast({ title: 'Offender point thresholds saved' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, tone: 'error' });
    } finally {
      setSavingThresh(false);
    }
  };

  const handleMoveOrdinal = async (
    category: 'Social' | 'Gameplay',
    list: PunishmentType[],
    idx: number,
    dir: -1 | 1,
  ) => {
    const targetIdx = idx + dir;
    if (targetIdx < 0 || targetIdx >= list.length) return;
    const next = [...list];
    const [moved] = next.splice(idx, 1);
    next.splice(targetIdx, 0, moved);
    try {
      await apiFetch('/v1/panel/settings/punishment-types/reorder', {
        method: 'POST',
        body: {
          category,
          ordinals: next.map((x) => x.ordinal),
        },
      });
      await refreshPunishmentTypes();
      toast({ title: `${category} /punish slot order updated` });
    } catch (err: any) {
      toast({ title: 'Reorder failed', description: err?.message, tone: 'error' });
    }
  };

  const handleOpenCreate = (cat: 'Social' | 'Gameplay') => {
    setIsCreating(true);
    setEditing({
      id: 99,
      ordinal: 99,
      name: '',
      category: cat,
      customizable: true,
      isCustomizable: true,
      appealable: true,
      canBeAltBlocking: true,
      canBeStatWiping: cat === 'Gameplay',
      staffDescription: '',
      playerDescription: '',
      durations: defaultMatrix(cat === 'Gameplay'),
      points: { low: 3, regular: 6, severe: 12 },
    });
  };

  const handleOpenEdit = (pt: PunishmentType) => {
    setIsCreating(false);
    const cloned: PunishmentType = JSON.parse(JSON.stringify(pt));
    if (!cloned.durations && cloned.ordinal > 5 && !cloned.singleSeverityPunishment) {
      cloned.durations = defaultMatrix(cloned.category === 'Gameplay');
    }
    if (!cloned.points) {
      cloned.points = { low: 2, regular: 5, severe: 10 };
    }
    setEditing(cloned);
  };

  const handleSaveType = async () => {
    if (!editing || !editing.name.trim()) return;
    setSavingType(true);
    try {
      // Exact Title-Case category contract ("Administrative", "Social", "Gameplay")
      const cat =
        editing.category === 'Administrative'
          ? 'Administrative'
          : editing.category === 'Social'
            ? 'Social'
            : 'Gameplay';

      const payload = {
        name: editing.name.trim(),
        category: cat,
        staffDescription: editing.staffDescription || '',
        playerDescription: editing.playerDescription || '',
        appealable: editing.appealable ?? true,
        canBeAltBlocking: editing.canBeAltBlocking ?? false,
        canBeStatWiping: editing.canBeStatWiping ?? false,
        singleSeverityPunishment: editing.singleSeverityPunishment ?? false,
        singleSeverityDurations: editing.singleSeverityDurations,
        singleSeverityPoints: editing.singleSeverityPoints,
        permanentUntilSkinChange: editing.permanentUntilSkinChange ?? false,
        permanentUntilUsernameChange: editing.permanentUntilUsernameChange ?? false,
        durations: editing.durations,
        points: editing.points,
      };

      if (isCreating) {
        await apiFetch('/v1/panel/settings/punishment-types', {
          method: 'POST',
          body: payload,
        });
        toast({ title: `Created punishment type "${payload.name}"` });
      } else {
        await apiFetch(`/v1/panel/settings/punishment-types/${editing.ordinal}`, {
          method: 'PATCH',
          body: payload,
        });
        toast({ title: `Updated "${payload.name}" (#${editing.ordinal})` });
      }
      setEditing(null);
      await refreshPunishmentTypes();
    } catch (err: any) {
      toast({ title: 'Could not save punishment type', description: err?.message, tone: 'error' });
    } finally {
      setSavingType(false);
    }
  };

  const handleDeleteType = async (pt: PunishmentType) => {
    if (pt.ordinal < 18) return;
    try {
      await apiFetch(`/v1/panel/settings/punishment-types/${pt.ordinal}`, {
        method: 'DELETE',
      });
      toast({ title: `Deleted "${pt.name}"` });
      await refreshPunishmentTypes();
    } catch (err: any) {
      toast({ title: 'Delete failed', description: err?.message, tone: 'error' });
    }
  };

  const handleResetDefaults = async () => {
    try {
      await apiFetch('/v1/panel/settings/punishment-types/reset', { method: 'POST' });
      await refreshPunishmentTypes();
      toast({ title: 'Reset to all 18 OrbitalSMP punishment types' });
    } catch (err: any) {
      toast({ title: 'Reset failed', description: err?.message, tone: 'error' });
    }
  };

  const updateCell = (
    sev: 'low' | 'regular' | 'severe',
    tier: 'first' | 'medium' | 'habitual',
    patch: Partial<DurationDetail>,
  ) => {
    if (!editing) return;
    const base = editing.durations || defaultMatrix(editing.category === 'Gameplay');
    const cur = base[sev]?.[tier] || { value: 24, unit: 'hours', type: 'mute' };
    setEditing({
      ...editing,
      durations: {
        ...base,
        [sev]: {
          ...base[sev],
          [tier]: { ...cur, ...patch },
        },
      },
    });
  };

  // In-game 9x6 chest slot layout:
  // Slot 13 = Target Player Skull
  // Slots 28,29,30 & 37,38,39 = Social[0..5]; 31,40 = Divider; 32,33,34 & 41,42,43 = Gameplay[0..5]
  const slotMap = useMemo(() => {
    const m = new Map<number, PunishmentType>();
    const socialSlots = [28, 29, 30, 37, 38, 39];
    const gameSlots = [32, 33, 34, 41, 42, 43];
    grouped.social.slice(0, 6).forEach((pt, i) => m.set(socialSlots[i], pt));
    grouped.gameplay.slice(0, 6).forEach((pt, i) => m.set(gameSlots[i], pt));
    return m;
  }, [grouped]);

  return (
    <div className="space-y-5">
      {/* In-Game /punish 9x6 Minecraft Chest GUI Preview */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Gamepad2 className="h-4 w-4 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                In-Game /punish Chest GUI Layout
              </h3>
              <p className="text-xs text-[#8993a8]">
                Minecraft · 9×6 slots. Select a type to edit its ladder. Slots #6–17 are fixed by the plugin.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <PillButton
              variant="ghost"
              size="xs"
              onClick={() => setShowGuiPreview((v) => !v)}
            >
              {showGuiPreview ? 'Hide Chest Grid' : 'Show Chest Grid'}
            </PillButton>
            <PillButton
              variant="ghost"
              size="xs"
              icon={<RotateCcw className="h-3 w-3" />}
              onClick={() => setConfirmType('reset')}
            >
              Reset Defaults
            </PillButton>
          </div>
        </div>

        {showGuiPreview && (
          <div className="mx-auto max-w-xl rounded-2xl border border-white/[0.08] bg-[#07090d] p-4">
            <div className="mb-2.5 flex items-center justify-between font-mono text-[11px] text-[#98a0b3]">
              <span>Punish › TargetPlayer</span>
              <span className="text-[#8993a8]">54-Slot Inventory</span>
            </div>
            <div className="grid grid-cols-9 gap-0.5 sm:gap-1.5">
              {Array.from({ length: 54 }, (_, slot) => {
                const pt = slotMap.get(slot);
                const isSkull = slot === 13;
                const isDivider = slot === 31 || slot === 40;
                const isSocialHeader = slot === 20;
                const isGameHeader = slot === 24;

                if (pt) {
                  const isSocial = pt.category === 'Social';
                  return (
                    <button
                      key={slot}
                      type="button"
                      onClick={() => handleOpenEdit(pt)}
                      title={`Slot ${slot} · #${pt.ordinal}: ${pt.name} (${pt.category})`}
                      className={`aspect-square min-w-0 overflow-hidden rounded-lg border p-0.5 sm:p-1 flex flex-col items-center justify-center text-center transition-all hover:scale-[1.04] cursor-pointer ${
                        isSocial
                          ? 'border-blue-400/40 bg-blue-500/16 text-blue-100 hover:border-blue-300/70'
                          : 'border-amber-400/40 bg-amber-500/16 text-amber-100 hover:border-amber-300/70'
                      }`}
                    >
                      <span className="font-mono text-[10px] lg:text-[8.5px] opacity-90 tabular-nums">
                        #{pt.ordinal}
                      </span>
                      <span className="hidden lg:line-clamp-2 text-[9px] font-semibold leading-tight">
                        {pt.name}
                      </span>
                    </button>
                  );
                }

                if (isSkull) {
                  return (
                    <div
                      key={slot}
                      title="Slot 13 · Target Player Head"
                      className="aspect-square rounded-lg border border-emerald-400/35 bg-emerald-500/12 flex items-center justify-center"
                    >
                      <McAvatar username="TargetPlayer" size={24} />
                    </div>
                  );
                }

                return (
                  <div
                    key={slot}
                    title={`Slot ${slot}`}
                    className={`aspect-square rounded-lg border flex items-center justify-center text-center font-mono text-[8.5px] select-none ${
                      isSocialHeader
                        ? 'border-blue-400/25 bg-blue-500/10 text-blue-300 font-semibold'
                        : isGameHeader
                          ? 'border-amber-400/25 bg-amber-500/10 text-amber-300 font-semibold'
                          : isDivider
                            ? 'border-white/[0.08] bg-white/[0.04] text-[#8993a8]'
                            : 'border-white/[0.03] bg-white/[0.012]'
                    }`}
                  >
                    {isSocialHeader
                      ? 'CHAT'
                      : isGameHeader
                        ? 'GAME'
                        : isDivider
                          ? '│'
                          : ''}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </GlassPanel>

      {/* Social & Gameplay Custom Escalation Lists (Borderless Divide Rows inside GlassPanel) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {(
          [
            {
              cat: 'Social' as const,
              title: 'Chat & Social',
              list: grouped.social,
              tone: 'blue' as const,
            },
            {
              cat: 'Gameplay' as const,
              title: 'Game & Account',
              list: grouped.gameplay,
              tone: 'amber' as const,
            },
          ] as const
        ).map((col) => (
          <GlassPanel key={col.cat} className="overflow-hidden flex flex-col">
            <div className="flex items-center justify-between gap-2 border-b border-white/[0.065] px-4 py-3.5">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="truncate text-xs font-semibold text-white">
                  {col.title}
                </h3>
                <StatusPill tone={col.tone}>{col.list.length}</StatusPill>
              </div>
              <PillButton
                variant="ghost"
                size="xs"
                icon={<Plus className="h-3 w-3" />}
                onClick={() => handleOpenCreate(col.cat)}
              >
                Add Type
              </PillButton>
            </div>

            <div className="divide-y divide-white/[0.055]">
              {col.list.map((pt, idx) => (
                <div
                  key={pt.ordinal}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 hover:bg-white/[0.02] transition-colors"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[10.5px] text-indigo-300 tabular-nums">
                        #{pt.ordinal}
                      </span>
                      <span className="truncate text-xs font-semibold text-white">
                        {pt.name}
                      </span>
                    </div>
                    {pt.staffDescription && (
                      <p className="mt-0.5 truncate text-[11px] text-[#8993a8]">
                        {pt.staffDescription}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      hidden={pt.ordinal < 18} disabled={idx === 0 || col.list[idx-1]?.ordinal < 18}
                      onClick={() => handleMoveOrdinal(col.cat, col.list, idx, -1)}
                      className="rounded p-1 text-[#8993a8] hover:bg-white/[0.06] hover:text-white disabled:opacity-30 cursor-pointer"
                      title="Move slot up"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      hidden={pt.ordinal < 18} disabled={idx === col.list.length - 1}
                      onClick={() => handleMoveOrdinal(col.cat, col.list, idx, 1)}
                      className="rounded p-1 text-[#8993a8] hover:bg-white/[0.06] hover:text-white disabled:opacity-30 cursor-pointer"
                      title="Move slot down"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <PillButton
                      variant="ghost"
                      size="xs"
                      icon={<Edit3 className="h-3 w-3" />}
                      onClick={() => handleOpenEdit(pt)}
                    >
                      Matrix
                    </PillButton>
                    <button
                      type="button"
                      hidden={pt.ordinal < 18} onClick={() => setConfirmType(pt)}
                      className="rounded p-1 text-[#8993a8] hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                      title="Delete type"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </GlassPanel>
        ))}
      </div>

      {/* Core Administrative Sanctions (0..5) */}
      <GlassPanel className="overflow-hidden">
        <div className="flex items-center justify-between gap-2 border-b border-white/[0.065] px-5 py-3.5">
          <div>
            <h3 className="text-xs font-semibold text-white">
              Core Administrative Sanctions
            </h3>
            <p className="text-[11px] text-[#8993a8]">
              Direct manual sanctions synced across panel and server commands
            </p>
          </div>
          <StatusPill tone="crimson">Administrative</StatusPill>
        </div>
        <div className="hairline-matrix grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6">
          {grouped.admin.map((pt) => (
            <button
              key={pt.ordinal}
              type="button"
              onClick={() => handleOpenEdit(pt)}
              className="hairline-cell p-3.5 text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
            >
              <div className="font-mono text-[10px] text-red-300 tabular-nums">
                #{pt.ordinal}
              </div>
              <div className="mt-0.5 text-xs font-semibold text-white truncate">
                {pt.name}
              </div>
            </button>
          ))}
        </div>
      </GlassPanel>

      {/* Offender Escalation Thresholds */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Offender Escalation Point Thresholds
            </h3>
            <p className="text-xs text-[#8993a8]">
              Controls automatic tier progression from 1st Offense → Medium → Habitual
            </p>
          </div>
          <PillButton
            variant="primary"
            size="sm"
            loading={savingThresh}
            icon={<Save className="h-3.5 w-3.5" />}
            onClick={handleSaveThresholds}
          >
            Save Thresholds
          </PillButton>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(['social', 'gameplay'] as const).map((cat) => (
            <div
              key={cat}
              className="rounded-xl glass-well p-4 space-y-3"
            >
              <div className="text-xs font-semibold capitalize text-white">
                {cat} Standing Thresholds
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-[#98a0b3] mb-1">
                    Medium (pts)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={thresholds[cat].medium}
                    onChange={(e) =>
                      setThresholds((prev) => ({
                        ...prev,
                        [cat]: { ...prev[cat], medium: Number(e.target.value) },
                      }))
                    }
                    className="w-full h-8 rounded-lg glass-input px-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#98a0b3] mb-1">
                    Habitual (pts)
                  </label>
                  <input
                    type="number"
                    min={2}
                    value={thresholds[cat].habitual}
                    onChange={(e) =>
                      setThresholds((prev) => ({
                        ...prev,
                        [cat]: { ...prev[cat], habitual: Number(e.target.value) },
                      }))
                    }
                    className="w-full h-8 rounded-lg glass-input px-2.5 font-mono text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#98a0b3] mb-1">
                    Expiry (mo)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={thresholds[cat].pointExpiryMonths}
                    onChange={(e) =>
                      setThresholds((prev) => ({
                        ...prev,
                        [cat]: {
                          ...prev[cat],
                          pointExpiryMonths: Number(e.target.value),
                        },
                      }))
                    }
                    className="w-full h-8 rounded-lg glass-input px-2.5 font-mono text-xs"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      </GlassPanel>

      {/* 3x3 Escalation Matrix Modal */}
      <Modal open={!!confirmType} onClose={() => setConfirmType(null)}
        title={confirmType === 'reset' ? 'Restore the 18 built-in types?' : 'Delete ' + (confirmType?.name || 'type') + '?'}>
        <p className="text-sm text-slate-300">{confirmType === 'reset'
          ? 'This replaces changes to built-in durations, points and descriptions. Custom types and existing records stay intact.'
          : 'This removes the rule from the panel. Rules used by existing punishments are protected.'}</p>
        <div className="mt-5 flex justify-end gap-2">
          <PillButton variant="ghost" onClick={() => setConfirmType(null)}>Cancel</PillButton>
          <PillButton variant="danger" onClick={() => {
            if (confirmType === 'reset') void handleResetDefaults();
            else if (confirmType) void handleDeleteType(confirmType);
            setConfirmType(null);
          }}>{confirmType === 'reset' ? 'Restore defaults' : 'Delete type'}</PillButton>
        </div>
      </Modal>
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={
          isCreating
            ? `Create ${editing?.category} Sanction`
            : `Configure "${editing?.name}" (#${editing?.ordinal})`
        }
        subtitle="Customize staff guidelines, disconnect reason, and 3×3 escalation durations."
        maxWidth="max-w-3xl"
        footer={
          <>
            <PillButton variant="ghost" size="sm" onClick={() => setEditing(null)}>
              Cancel
            </PillButton>
            <PillButton
              variant="primary"
              size="sm"
              loading={savingType}
              onClick={handleSaveType}
            >
              Save Sanction Type
            </PillButton>
          </>
        }
      >
        {editing && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#98a0b3] mb-1">Name</label>
                <input
                  type="text"
                  disabled={editing.ordinal < 18 && !isCreating}
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  placeholder="e.g. Chat Abuse"
                  className="w-full h-9 rounded-xl glass-input px-3 text-xs disabled:opacity-50"
                />
              </div>
              <div>
                <label className="block text-[#98a0b3] mb-1">Category</label>
                <GlassSelect
                  disabled={editing.ordinal < 18 && !isCreating}
                  value={editing.category}
                  onChange={(val) => setEditing({ ...editing, category: val })}
                  options={
                    editing.ordinal <= 5 && !isCreating
                      ? CATEGORY_ADMIN_OPTIONS
                      : CATEGORY_EDITABLE_OPTIONS
                  }
                  size="md"
                  className="w-full"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#98a0b3] mb-1">
                  Staff Guideline Description
                </label>
                <input
                  type="text"
                  value={editing.staffDescription || ''}
                  onChange={(e) =>
                    setEditing({ ...editing, staffDescription: e.target.value })
                  }
                  className="w-full h-9 rounded-xl glass-input px-3 text-xs"
                />
              </div>
              <div>
                <label className="block text-[#98a0b3] mb-1">
                  Player Disconnect / Mute Reason
                </label>
                <input
                  type="text"
                  value={editing.playerDescription || ''}
                  onChange={(e) =>
                    setEditing({ ...editing, playerDescription: e.target.value })
                  }
                  className="w-full h-9 rounded-xl glass-input px-3 text-xs"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-5 pt-0.5">
              <GlassCheckbox
                checked={editing.appealable ?? true}
                onChange={(checked) =>
                  setEditing({ ...editing, appealable: checked })
                }
                label="Appealable"
              />
              <GlassCheckbox
                checked={editing.canBeAltBlocking ?? false}
                onChange={(checked) =>
                  setEditing({ ...editing, canBeAltBlocking: checked })
                }
                label="Allow Alt-IP Blocking"
              />
              <GlassCheckbox
                checked={editing.canBeStatWiping ?? false}
                onChange={(checked) =>
                  setEditing({ ...editing, canBeStatWiping: checked })
                }
                label="Allow Stat Wipe"
              />
            </div>

            {/* 3x3 Severity x Offense Level Matrix for customizable types */}
            {(editing.ordinal > 5 || isCreating) && !editing.singleSeverityPunishment && (
              <div className="space-y-3 pt-3 border-t border-white/[0.075]">
                <div className="font-semibold text-white">
                  3×3 Escalation Matrix (Severity × Offense Tier) & Offender Points
                </div>
                {(['low', 'regular', 'severe'] as const).map((sev) => (
                  <div
                    key={sev}
                    className="rounded-xl glass-well p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase tracking-wide text-indigo-300">
                        {sev} Severity
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[#8993a8]">Points:</span>
                        <input
                          type="number"
                          min={0}
                          value={editing.points?.[sev] ?? 0}
                          onChange={(e) =>
                            setEditing({
                              ...editing,
                              points: {
                                low: editing.points?.low ?? 1,
                                regular: editing.points?.regular ?? 3,
                                severe: editing.points?.severe ?? 6,
                                [sev]: Number(e.target.value),
                              },
                            })
                          }
                          className="w-16 h-7 rounded-lg glass-input px-2 font-mono text-xs text-center"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {(['first', 'medium', 'habitual'] as const).map((tier) => {
                        const cell = editing.durations?.[sev]?.[tier] || {
                          value: 1,
                          unit: 'days',
                          type: 'mute',
                        };
                        const isPerm = cell.type.includes('permanent');
                        return (
                          <div
                            key={tier}
                            className="rounded-lg bg-black/25 p-2.5 space-y-2"
                          >
                            <div className="text-[10px] font-mono uppercase text-[#8993a8]">
                              {tier} Offense
                            </div>
                            <div className="grid grid-cols-[64px_1fr] gap-1.5">
                              <input
                                type="number"
                                min={0}
                                disabled={isPerm}
                                value={isPerm ? 0 : cell.value}
                                onChange={(e) =>
                                  updateCell(sev, tier, {
                                    value: Number(e.target.value),
                                  })
                                }
                                className="h-7 rounded-lg glass-input px-2 font-mono text-[11px] disabled:opacity-40"
                              />
                              <GlassSelect
                                disabled={isPerm}
                                value={cell.unit || 'hours'}
                                onChange={(unit) => updateCell(sev, tier, { unit })}
                                options={DURATION_UNIT_OPTIONS}
                                size="xs"
                                menuMinWidth={110}
                                className="w-full"
                              />
                            </div>
                            <GlassSelect
                              value={cell.type}
                              onChange={(type) => updateCell(sev, tier, { type })}
                              options={DURATION_TYPE_OPTIONS}
                              size="xs"
                              menuMinWidth={160}
                              className="w-full font-mono"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
