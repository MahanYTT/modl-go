import React, { useCallback, useEffect, useState } from 'react';
import {
  Edit3,
  Gamepad2,
  MailPlus,
  Plus,
  Search,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useWorkstation } from '../../lib/context';
import type { PermissionDef, StaffMember, StaffRole } from '../../lib/types';
import { PillButton } from '../ui/PillButton';
import { GlassPanel, McAvatar, Modal, StatusPill } from '../ui/Primitives';

export function StaffRolesSettingsTab() {
  const { user, refreshAuth, toast } = useWorkstation();

  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [roles, setRoles] = useState<StaffRole[]>([]);
  const [permissions, setPermissions] = useState<PermissionDef[]>([]);
  const [loading, setLoading] = useState(true);

  // Invite Staff modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('');
  const [inviting, setInviting] = useState(false);

  // Assign Minecraft Player modal (works seamlessly for Super Admin too!)
  const [assignTarget, setAssignTarget] = useState<StaffMember | null>(null);
  const [playerQuery, setPlayerQuery] = useState('');
  const [playerResults, setPlayerResults] = useState<any[]>([]);
  const [selectedMc, setSelectedMc] = useState<{ uuid: string; username: string } | null>(
    null,
  );
  const [manualMcUuid, setManualMcUuid] = useState('');
  const [manualMcName, setManualMcName] = useState('');
  const [assigning, setAssigning] = useState(false);

  // Role Editor modal
  const [editingRole, setEditingRole] = useState<StaffRole | null>(null);
  const [creatingRole, setCreatingRole] = useState(false);
  const [savingRole, setSavingRole] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    await Promise.all([
      apiFetch<any>('/v1/panel/staff')
        .then((r) => {
          const list: StaffMember[] = Array.isArray(r?.staff)
            ? r.staff
            : Array.isArray(r)
              ? r
              : [];
          // Ensure current Super Admin is always shown in roster even before first DB row
          if (
            user?.email &&
            !list.some((m) => m.email?.toLowerCase() === user.email.toLowerCase())
          ) {
            list.unshift({
              id: user.id || 'super-admin',
              email: user.email,
              username: user.username || 'Admin',
              role: user.role || 'Super Admin',
              status: 'Active',
              assignedMinecraftUuid: user.minecraftUuid,
              assignedMinecraftUsername: user.minecraftUsername,
            });
          }
          setStaff(list);
        })
        .catch(() => {}),
      apiFetch<any>('/v1/panel/roles')
        .then((r) => {
          const list = Array.isArray(r?.roles) ? r.roles : [];
          setRoles(list);
          if (!inviteRole && list.length > 0) {
            const nonSuper = list.find((x: StaffRole) => x.name !== 'Super Admin');
            if (nonSuper) setInviteRole(nonSuper.name);
          }
        })
        .catch(() => {}),
      apiFetch<any>('/v1/panel/roles/permissions')
        .then((r) =>
          setPermissions(Array.isArray(r?.permissions) ? r.permissions : []),
        )
        .catch(() => {}),
    ]);
    setLoading(false);
  }, [user, inviteRole]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Search players inside Assign Minecraft Player modal
  useEffect(() => {
    if (!assignTarget) return;
    const q = playerQuery.trim();
    let cancelled = false;
    const url =
      q.length >= 1
        ? `/v1/panel/players/directory?search=${encodeURIComponent(q)}&limit=20`
        : `/v1/panel/players/directory?limit=20`;
    apiFetch<any>(url)
      .then((res) => {
        if (!cancelled) {
          setPlayerResults(Array.isArray(res?.players) ? res.players : []);
        }
      })
      .catch(() => {
        if (!cancelled) setPlayerResults([]);
      });
    return () => {
      cancelled = true;
    };
  }, [assignTarget, playerQuery]);

  const handleInviteStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    setInviting(true);
    try {
      await apiFetch('/v1/panel/staff/invite', {
        method: 'POST',
        body: {
          email: inviteEmail.trim(),
          role: inviteRole,
        },
      });
      toast({ title: `Invitation sent to ${inviteEmail.trim()}` });
      setInviteOpen(false);
      setInviteEmail('');
      loadData();
    } catch (err: any) {
      toast({ title: 'Invitation failed', description: err?.message, tone: 'error' });
    } finally {
      setInviting(false);
    }
  };

  const handleChangeStaffRole = async (member: StaffMember, newRoleName: string) => {
    try {
      await apiFetch(`/v1/panel/staff/${encodeURIComponent(member.id)}/role`, {
        method: 'PATCH',
        body: { role: newRoleName },
      });
      toast({ title: `Updated ${member.email} role to ${newRoleName}` });
      loadData();
    } catch (err: any) {
      toast({ title: 'Role update failed', description: err?.message, tone: 'error' });
    }
  };

  const handleRemoveStaff = async (member: StaffMember) => {
    try {
      await apiFetch(`/v1/panel/staff/${encodeURIComponent(member.id)}`, {
        method: 'DELETE',
      });
      toast({ title: `Removed ${member.email}` });
      loadData();
    } catch (err: any) {
      toast({ title: 'Remove failed', description: err?.message, tone: 'error' });
    }
  };

  const handleAssignMinecraft = async (clear = false) => {
    if (!assignTarget) return;
    setAssigning(true);
    try {
      const targetUuid = clear
        ? undefined
        : selectedMc?.uuid || manualMcUuid.trim() || undefined;
      const targetName = clear
        ? undefined
        : selectedMc?.username || manualMcName.trim() || undefined;

      if (!clear && (!targetUuid || !targetName)) {
        toast({
          title: 'Select a player or enter both UUID & username',
          tone: 'error',
        });
        setAssigning(false);
        return;
      }

      await apiFetch(
        `/v1/panel/staff/${encodeURIComponent(assignTarget.email)}/minecraft-player`,
        {
          method: 'PATCH',
          body: clear
            ? {}
            : {
                minecraftUuid: targetUuid,
                minecraftUsername: targetName,
              },
        },
      );
      toast({
        title: clear
          ? `Unlinked Minecraft player from ${assignTarget.email}`
          : `Linked ${targetName} to ${assignTarget.email}`,
      });
      setAssignTarget(null);
      setSelectedMc(null);
      setManualMcUuid('');
      setManualMcName('');
      await loadData();
      await refreshAuth();
    } catch (err: any) {
      toast({
        title: 'Minecraft assignment failed',
        description: err?.message,
        tone: 'error',
      });
    } finally {
      setAssigning(false);
    }
  };

  const handleSaveRole = async () => {
    if (!editingRole || !editingRole.name.trim()) return;
    setSavingRole(true);
    try {
      const body = {
        name: editingRole.name.trim(),
        description: editingRole.description.trim() || `${editingRole.name} staff role`,
        permissions: editingRole.permissions,
      };
      if (creatingRole) {
        await apiFetch('/v1/panel/roles', { method: 'POST', body });
        toast({ title: `Created role "${body.name}"` });
      } else {
        await apiFetch(`/v1/panel/roles/${encodeURIComponent(editingRole.id)}`, {
          method: 'PUT',
          body,
        });
        toast({ title: `Updated role "${body.name}"` });
      }
      setEditingRole(null);
      loadData();
    } catch (err: any) {
      toast({ title: 'Could not save role', description: err?.message, tone: 'error' });
    } finally {
      setSavingRole(false);
    }
  };

  const handleDeleteRole = async (role: StaffRole) => {
    try {
      await apiFetch(`/v1/panel/roles/${encodeURIComponent(role.id)}`, {
        method: 'DELETE',
      });
      toast({ title: `Deleted role "${role.name}"` });
      loadData();
    } catch (err: any) {
      toast({ title: 'Delete role failed', description: err?.message, tone: 'error' });
    }
  };

  const togglePerm = (permId: string) => {
    if (!editingRole) return;
    const has = editingRole.permissions.includes(permId);
    const children = permissions
      .filter((p) => p.parentId === permId)
      .map((p) => p.id);
    const next = has
      ? editingRole.permissions.filter((p) => p !== permId)
      : Array.from(new Set([...editingRole.permissions, permId, ...children]));
    setEditingRole({ ...editingRole, permissions: next });
  };

  const permCategories = ['punishment', 'ticket', 'staff', 'admin'];

  return (
    <div className="space-y-5">
      {/* Staff Roster Card */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Users className="h-4 w-4 text-indigo-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Staff Roster & In-Game Minecraft Account Linking
              </h3>
              <p className="text-xs text-[#6c7486]">
                Link staff emails (including Super Admin) to Minecraft UUIDs so modl-plugin-lite syncs in-game permissions live
              </p>
            </div>
          </div>

          <PillButton
            variant="primary"
            size="sm"
            icon={<MailPlus className="h-3.5 w-3.5" />}
            onClick={() => setInviteOpen(true)}
          >
            Invite Staff
          </PillButton>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.07] text-[11px] uppercase tracking-wider text-[#6c7486]">
                <th className="py-2.5 pr-3">Staff Member</th>
                <th className="py-2.5 px-3">Role</th>
                <th className="py-2.5 px-3">Linked Minecraft Account</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 pl-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {staff.map((m) => {
                const isSuper =
                  m.role === 'Super Admin' || m.roleId === 'super-admin';
                return (
                  <tr key={m.id || m.email} className="hover:bg-white/[0.025]">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-white">
                        {m.username || m.email.split('@')[0]}
                      </div>
                      <div className="font-mono text-[11px] text-[#6c7486]">
                        {m.email}
                      </div>
                    </td>

                    <td className="py-3 px-3">
                      {isSuper ? (
                        <StatusPill tone="amber">Super Admin</StatusPill>
                      ) : (
                        <select
                          value={m.role}
                          onChange={(e) => handleChangeStaffRole(m, e.target.value)}
                          className="rounded-full glass-input px-2.5 py-1 text-xs bg-[#12161f]"
                        >
                          {roles
                            .filter((r) => r.name !== 'Super Admin')
                            .map((r) => (
                              <option key={r.id} value={r.name}>
                                {r.name}
                              </option>
                            ))}
                        </select>
                      )}
                    </td>

                    <td className="py-3 px-3">
                      {m.assignedMinecraftUsername ? (
                        <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1">
                          <McAvatar
                            uuid={m.assignedMinecraftUuid}
                            username={m.assignedMinecraftUsername}
                            size={18}
                          />
                          <span className="font-mono text-xs text-emerald-200">
                            {m.assignedMinecraftUsername}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[#6c7486]">Not linked</span>
                      )}
                    </td>

                    <td className="py-3 px-3">
                      <StatusPill
                        tone={
                          m.status === 'Pending Invitation' ? 'amber' : 'emerald'
                        }
                      >
                        {m.status || 'Active'}
                      </StatusPill>
                    </td>

                    <td className="py-3 pl-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {m.status !== 'Pending Invitation' && (
                          <PillButton
                            variant="ghost"
                            size="xs"
                            icon={<Gamepad2 className="h-3 w-3 text-indigo-300" />}
                            onClick={() => {
                              setAssignTarget(m);
                              setPlayerQuery('');
                              setSelectedMc(null);
                            }}
                          >
                            {m.assignedMinecraftUsername ? 'Change MC' : 'Assign MC'}
                          </PillButton>
                        )}
                        {!isSuper && (
                          <button
                            type="button"
                            onClick={() => handleRemoveStaff(m)}
                            className="rounded-full p-1.5 text-[#6c7486] hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                            title="Remove staff member"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </GlassPanel>

      {/* Roles & Permissions Matrix */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Shield className="h-4 w-4 text-emerald-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">
                Roles & Granular Permissions Matrix
              </h3>
              <p className="text-xs text-[#6c7486]">
                Configure panel & in-game permissions for Administrators, Moderators, Helpers, and custom ranks
              </p>
            </div>
          </div>

          <PillButton
            variant="ghost"
            size="sm"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => {
              setCreatingRole(true);
              setEditingRole({
                id: '',
                name: '',
                description: '',
                permissions: ['punishment.view', 'ticket.view.all'],
              });
            }}
          >
            Create Role
          </PillButton>
        </div>

        {loading && roles.length === 0 ? (
          <p className="text-xs text-[#6c7486]">Loading roles…</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {roles.map((r) => {
              const isSuper = r.name === 'Super Admin' || r.id === 'super-admin';
              return (
                <div
                  key={r.id}
                  className="rounded-2xl border border-white/[0.08] bg-white/[0.025] p-4 flex flex-col justify-between gap-3"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-white">
                          {r.name}
                        </span>
                        {isSuper && <StatusPill tone="amber">All Permissions</StatusPill>}
                        {r.isDefault && <StatusPill tone="indigo">Default</StatusPill>}
                      </div>
                      {!isSuper && (
                        <div className="flex items-center gap-1">
                          <PillButton
                            variant="ghost"
                            size="xs"
                            icon={<Edit3 className="h-3 w-3" />}
                            onClick={() => {
                              setCreatingRole(false);
                              setEditingRole({
                                ...r,
                                permissions: [...(r.permissions || [])],
                              });
                            }}
                          >
                            Permissions
                          </PillButton>
                          <button
                            type="button"
                            onClick={() => handleDeleteRole(r)}
                            className="rounded p-1 text-[#6c7486] hover:bg-red-500/15 hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                    <p className="mt-1 text-xs text-[#6c7486]">{r.description}</p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {isSuper ? (
                      <StatusPill tone="emerald">Full Network Control (*)</StatusPill>
                    ) : (
                      <StatusPill tone="indigo">
                        {r.permissions?.length || 0} granted permission(s)
                      </StatusPill>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassPanel>

      {/* Invite Staff Modal */}
      <Modal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite Staff Member"
        subtitle="Creates an invitation record so a moderator can join the workstation."
        footer={
          <>
            <PillButton variant="ghost" size="sm" onClick={() => setInviteOpen(false)}>
              Cancel
            </PillButton>
            <PillButton
              variant="primary"
              size="sm"
              loading={inviting}
              disabled={!inviteEmail.trim() || !inviteRole}
              onClick={handleInviteStaff}
            >
              Send Invitation
            </PillButton>
          </>
        }
      >
        <form onSubmit={handleInviteStaff} className="space-y-3.5">
          <div>
            <label className="block text-xs text-[#a1a8b8] mb-1">Staff Email</label>
            <input
              type="email"
              required
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="moderator@orbitalsmp.com"
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs text-[#a1a8b8] mb-1">Role</label>
            <select
              value={inviteRole}
              onChange={(e) => setInviteRole(e.target.value)}
              className="w-full rounded-xl glass-input px-3.5 py-2 text-xs bg-[#12161f]"
            >
              {roles
                .filter((r) => r.name !== 'Super Admin')
                .map((r) => (
                  <option key={r.id} value={r.name}>
                    {r.name}
                  </option>
                ))}
            </select>
          </div>
        </form>
      </Modal>

      {/* Assign Minecraft Player Modal */}
      <Modal
        open={Boolean(assignTarget)}
        onClose={() => setAssignTarget(null)}
        title="Link Minecraft Player to Staff Account"
        subtitle={
          assignTarget
            ? `${assignTarget.email} (${assignTarget.role})`
            : undefined
        }
        footer={
          <div className="flex w-full items-center justify-between">
            {assignTarget?.assignedMinecraftUuid ? (
              <PillButton
                variant="danger"
                size="sm"
                loading={assigning}
                onClick={() => handleAssignMinecraft(true)}
              >
                Unlink Current Player
              </PillButton>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <PillButton
                variant="ghost"
                size="sm"
                onClick={() => setAssignTarget(null)}
              >
                Cancel
              </PillButton>
              <PillButton
                variant="primary"
                size="sm"
                loading={assigning}
                onClick={() => handleAssignMinecraft(false)}
              >
                Link Minecraft Account
              </PillButton>
            </div>
          </div>
        }
      >
        <div className="space-y-3.5 text-xs">
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#6c7486]" />
            <input
              type="text"
              value={playerQuery}
              onChange={(e) => setPlayerQuery(e.target.value)}
              placeholder="Search players who have joined OrbitalSMP…"
              className="w-full rounded-xl glass-input pl-9 pr-3.5 py-2 text-xs"
            />
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1.5 rounded-xl border border-white/[0.08] bg-black/20 p-2">
            {playerResults.length === 0 ? (
              <p className="py-4 text-center text-[#6c7486]">
                No players matched in directory — enter UUID & username manually below.
              </p>
            ) : (
              playerResults.map((pl) => {
                const active = selectedMc?.uuid === pl.uuid;
                return (
                  <button
                    key={pl.uuid}
                    type="button"
                    onClick={() =>
                      setSelectedMc({ uuid: pl.uuid, username: pl.username })
                    }
                    className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-left cursor-pointer ${
                      active
                        ? 'bg-indigo-500/20 border border-indigo-400/40 text-white'
                        : 'hover:bg-white/[0.05]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <McAvatar uuid={pl.uuid} username={pl.username} size={24} />
                      <div>
                        <div className="font-semibold text-white">{pl.username}</div>
                        <div className="font-mono text-[10px] text-[#6c7486]">
                          {pl.uuid}
                        </div>
                      </div>
                    </div>
                    {active && <StatusPill tone="emerald">Selected</StatusPill>}
                  </button>
                );
              })
            )}
          </div>

          <div className="border-t border-white/[0.07] pt-3 space-y-2">
            <div className="text-[11px] font-medium text-[#a1a8b8]">
              Or enter UUID & Username manually:
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                value={manualMcName}
                onChange={(e) => {
                  setManualMcName(e.target.value);
                  setSelectedMc(null);
                }}
                placeholder="Minecraft Username"
                className="rounded-xl glass-input px-3 py-2 text-xs"
              />
              <input
                type="text"
                value={manualMcUuid}
                onChange={(e) => {
                  setManualMcUuid(e.target.value);
                  setSelectedMc(null);
                }}
                placeholder="550e8400-e29b-41d4-a716-..."
                className="rounded-xl glass-input px-3 py-2 font-mono text-xs"
              />
            </div>
          </div>
        </div>
      </Modal>

      {/* Role Permissions Editor Modal */}
      <Modal
        open={Boolean(editingRole)}
        onClose={() => setEditingRole(null)}
        title={creatingRole ? 'Create Staff Role' : `Edit Role · ${editingRole?.name}`}
        maxWidth="max-w-3xl"
        footer={
          <>
            <PillButton
              variant="ghost"
              size="sm"
              onClick={() => setEditingRole(null)}
            >
              Cancel
            </PillButton>
            <PillButton
              variant="primary"
              size="sm"
              loading={savingRole}
              onClick={handleSaveRole}
            >
              Save Role
            </PillButton>
          </>
        }
      >
        {editingRole && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[#a1a8b8] mb-1">Role Name</label>
                <input
                  type="text"
                  value={editingRole.name}
                  onChange={(e) =>
                    setEditingRole({ ...editingRole, name: e.target.value })
                  }
                  placeholder="Senior Moderator"
                  className="w-full rounded-xl glass-input px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[#a1a8b8] mb-1">Description</label>
                <input
                  type="text"
                  value={editingRole.description}
                  onChange={(e) =>
                    setEditingRole({
                      ...editingRole,
                      description: e.target.value,
                    })
                  }
                  placeholder="Handles appeals, bans, and chat triage"
                  className="w-full rounded-xl glass-input px-3 py-2 text-xs"
                />
              </div>
            </div>

            <div className="space-y-3 pt-2 border-t border-white/[0.08]">
              {permCategories.map((cat) => {
                const catPerms = permissions.filter((p) => p.category === cat);
                if (catPerms.length === 0) return null;
                return (
                  <div
                    key={cat}
                    className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3.5 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold uppercase tracking-wider text-indigo-300">
                        {cat} Permissions
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const ids = catPerms.map((p) => p.id);
                          const allOn = ids.every((id) =>
                            editingRole.permissions.includes(id),
                          );
                          setEditingRole({
                            ...editingRole,
                            permissions: allOn
                              ? editingRole.permissions.filter((id) => !ids.includes(id))
                              : Array.from(new Set([...editingRole.permissions, ...ids])),
                          });
                        }}
                        className="text-[11px] text-[#a1a8b8] hover:text-white cursor-pointer"
                      >
                        Toggle All
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {catPerms.map((perm) => {
                        const checked = editingRole.permissions.includes(perm.id);
                        return (
                          <label
                            key={perm.id}
                            className="flex items-start gap-2 rounded-lg bg-black/20 p-2 cursor-pointer hover:bg-white/[0.04]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => togglePerm(perm.id)}
                              className="mt-0.5 accent-indigo-500"
                            />
                            <div className="min-w-0">
                              <div className="font-medium text-white truncate">
                                {perm.name}
                              </div>
                              <div className="font-mono text-[10px] text-[#6c7486] truncate">
                                {perm.id}
                              </div>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
