import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Fingerprint,
  KeyRound,
  Lock,
  Mail,
  Server,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import {
  apiFetch,
  getServerDomain,
  performPasskeyAuthentication,
} from '../lib/api';
import { useWorkstation } from '../lib/context';
import { PillButton } from '../components/ui/PillButton';
import { GlassPanel, StatusPill } from '../components/ui/Primitives';

export function AuthPage({
  mode = 'login',
}: {
  mode?: 'login' | 'register' | 'accept-invite' | 'verify' | 'staff-2fa';
}) {
  const { publicSettings, refreshAuth, toast } = useWorkstation();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams<{ token?: string }>();

  const searchParams = new URLSearchParams(location.search);
  const queryToken = searchParams.get('token') || params.token || '';

  const serverExists = publicSettings?.serverExists !== false;
  const [activeMode, setActiveMode] = useState<'login' | 'register'>(
    mode === 'register' || !serverExists ? 'register' : 'login',
  );
  const [authTab, setAuthTab] = useState<'password' | 'otp' | 'passkey'>('password');

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Registration / First-time setup state
  const [serverName, setServerName] = useState('OrbitalSMP');
  const [customDomain, setCustomDomain] = useState(getServerDomain());
  const [adminPassword, setAdminPassword] = useState('');

  // Invitation / 2FA state
  const [inviteInfo, setInviteInfo] = useState<any | null>(null);
  const [inviteUsername, setInviteUsername] = useState('');
  const [twoFaDone, setTwoFaDone] = useState(false);

  useEffect(() => {
    if (mode === 'register' || publicSettings?.serverExists === false) {
      setActiveMode('register');
    }
  }, [mode, publicSettings?.serverExists]);

  // Handle /verify?token=...
  useEffect(() => {
    if (mode !== 'verify' || !queryToken) return;
    let cancelled = false;
    (async () => {
      setBusy(true);
      setError(null);
      try {
        const res = await apiFetch<any>(
          `/v1/public/registration/verify?token=${encodeURIComponent(queryToken)}`,
        );
        if (res?.autoLoginToken) {
          await apiFetch('/v1/public/registration/auto-login', {
            method: 'POST',
            body: { token: res.autoLoginToken },
          });
          await refreshAuth();
          if (!cancelled) navigate('/');
          return;
        }
        if (!cancelled) {
          setInfoMsg('Email verified! You may now sign in.');
          setActiveMode('login');
        }
      } catch (err: any) {
        if (!cancelled) setError(err?.message || 'Verification failed');
      } finally {
        if (!cancelled) setBusy(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode, queryToken, refreshAuth, navigate]);

  // Handle /accept-invitation?token=...
  useEffect(() => {
    if (mode !== 'accept-invite' || !queryToken) return;
    apiFetch<any>(
      `/v1/public/staff/invitations/accept?token=${encodeURIComponent(queryToken)}`,
    )
      .then((res) => {
        setInviteInfo(res);
        if (res?.email) {
          setInviteUsername(String(res.email).split('@')[0]);
        }
      })
      .catch((err) => setError(err?.message || 'Invalid or expired invitation link'));
  }, [mode, queryToken]);

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch('/v1/panel/auth/login-password', {
        method: 'POST',
        body: { email: email.trim(), password },
      });
      await refreshAuth();
      toast({ title: 'Welcome back to Modl Workstation' });
      navigate('/');
    } catch (err: any) {
      setError(err?.message || 'Invalid email or password');
    } finally {
      setBusy(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await apiFetch<any>('/v1/panel/auth/send-email-code', {
        method: 'POST',
        body: { email: email.trim() },
      });
      setOtpSent(true);
      setInfoMsg(res?.message || 'Verification code sent to your email.');
    } catch (err: any) {
      setError(err?.message || 'Could not send verification code');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch('/v1/panel/auth/verify-email-code', {
        method: 'POST',
        body: { email: email.trim(), code: otpCode.trim() },
      });
      await refreshAuth();
      toast({ title: 'Signed in via verification code' });
      navigate('/');
    } catch (err: any) {
      setError(err?.message || 'Invalid or expired code');
    } finally {
      setBusy(false);
    }
  };

  const handlePasskeyLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      const startEndpoint = email.trim()
        ? '/v1/panel/auth/webauthn/login/options'
        : '/v1/panel/auth/webauthn/login/start';
      const startRes = await apiFetch<any>(startEndpoint, {
        method: 'POST',
        body: email.trim() ? { email: email.trim() } : {},
      });
      const credential = await performPasskeyAuthentication(startRes.options);
      await apiFetch('/v1/panel/auth/webauthn/login/verify', {
        method: 'POST',
        body: {
          challengeId: startRes.challengeId,
          credential,
        },
      });
      await refreshAuth();
      toast({ title: 'Authenticated with Passkey' });
      navigate('/');
    } catch (err: any) {
      setError(err?.message || 'Passkey sign-in cancelled or failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterServer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch('/v1/public/registration', {
        method: 'POST',
        body: {
          serverName: serverName.trim(),
          customDomain: customDomain.trim() || getServerDomain(),
          email: email.trim(),
        },
      });
      if (adminPassword.trim().length >= 8) {
        try {
          await apiFetch('/v1/panel/auth/password', {
            method: 'POST',
            body: { newPassword: adminPassword },
          });
        } catch {
          // If SMTP verification is required before session creation
        }
      }
      await refreshAuth();
      toast({
        title: `${serverName} initialized`,
        description: 'Self-hosted workspace ready.',
      });
      navigate('/');
    } catch (err: any) {
      setError(err?.message || 'Failed to initialize server');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await apiFetch('/v1/public/staff/invitations/accept', {
        method: 'POST',
        body: {
          token: queryToken,
          username: inviteUsername.trim(),
        },
      });
      if (adminPassword.trim().length >= 8) {
        await apiFetch('/v1/panel/auth/password', {
          method: 'POST',
          body: { newPassword: adminPassword },
        }).catch(() => {});
      }
      await refreshAuth();
      toast({ title: 'Staff invitation accepted!' });
      navigate('/');
    } catch (err: any) {
      setError(err?.message || 'Failed to accept invitation');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyStaff2FA = async () => {
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/v1/public/staff/2fa/verify/${encodeURIComponent(queryToken)}`, {
        method: 'POST',
      });
      setTwoFaDone(true);
      toast({ title: 'In-game 2FA session verified!' });
    } catch (err: any) {
      setError(err?.message || '2FA verification failed or token expired');
    } finally {
      setBusy(false);
    }
  };

  const brandTitle = publicSettings?.serverDisplayName || 'OrbitalSMP';

  return (
    <div className="workstation-mesh min-h-screen w-full flex flex-col items-center justify-center p-4 relative overflow-hidden">
      {/* Subtle Ambient Mesh Glows */}
      <div className="pointer-events-none absolute -top-40 left-1/2 -translate-x-1/2 h-96 w-[620px] rounded-full bg-indigo-600/15 blur-[130px]" />
      <div className="pointer-events-none absolute bottom-0 right-10 h-64 w-64 rounded-full bg-blue-600/10 blur-[110px]" />

      <div className="w-full max-w-[430px] relative z-10 animate-panel-in">
        {/* Top Brand Badge */}
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl border border-indigo-400/30 bg-indigo-500/15 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]">
            {publicSettings?.panelIconUrl ? (
              <img
                src={publicSettings.panelIconUrl}
                alt={brandTitle}
                className="h-8 w-8 rounded-lg object-cover"
              />
            ) : (
              <Shield className="h-6 w-6 text-indigo-300" />
            )}
          </div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-bold tracking-tight text-white">
              {brandTitle}
            </h1>
            <StatusPill tone="indigo">Self-Hosted</StatusPill>
          </div>
          <p className="mt-1 text-xs text-[#a1a8b8]">
            Desktop-class Minecraft moderation & triage workstation
          </p>
        </div>

        <GlassPanel elevated className="p-6 sm:p-7 space-y-5">
          {error && (
            <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
              <AlertCircle className="h-4 w-4 text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {infoMsg && (
            <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{infoMsg}</span>
            </div>
          )}

          {mode === 'staff-2fa' ? (
            <div className="space-y-4 text-center">
              <ShieldCheck className="mx-auto h-10 w-10 text-emerald-400" />
              <div>
                <h2 className="text-base font-semibold text-white">
                  In-Game Staff 2FA Verification
                </h2>
                <p className="mt-1 text-xs text-[#a1a8b8]">
                  Confirm your current IP session to unlock in-game moderation commands on{' '}
                  {brandTitle}.
                </p>
              </div>
              {twoFaDone ? (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/12 p-3 text-xs text-emerald-300">
                  Verified! You can return to Minecraft now.
                </div>
              ) : (
                <PillButton
                  variant="success"
                  size="lg"
                  className="w-full"
                  loading={busy}
                  onClick={handleVerifyStaff2FA}
                >
                  Approve In-Game Session
                </PillButton>
              )}
            </div>
          ) : mode === 'accept-invite' ? (
            <form onSubmit={handleAcceptInvite} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Accept Staff Invitation
                </h2>
                <p className="mt-0.5 text-xs text-[#a1a8b8]">
                  {inviteInfo?.email
                    ? `Joining as ${inviteInfo.email} (${inviteInfo.role || 'Staff'})`
                    : 'Complete your staff profile to access the workstation.'}
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                  Display Username
                </label>
                <input
                  type="text"
                  required
                  value={inviteUsername}
                  onChange={(e) => setInviteUsername(e.target.value)}
                  placeholder="Moderator handle"
                  className="w-full rounded-xl glass-input px-3.5 py-2.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                  Set Password (optional, min 8 chars)
                </label>
                <input
                  type="password"
                  minLength={8}
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full rounded-xl glass-input px-3.5 py-2.5 text-sm"
                />
              </div>
              <PillButton
                type="submit"
                variant="primary"
                size="lg"
                loading={busy}
                className="w-full"
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                Join Workstation
              </PillButton>
            </form>
          ) : activeMode === 'register' ? (
            /* INITIAL SERVER SETUP / REGISTRATION */
            <form onSubmit={handleRegisterServer} className="space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  Initialize Self-Hosted Server
                </h2>
                <p className="mt-0.5 text-xs text-[#a1a8b8]">
                  Configure your primary Minecraft network & Super Admin account.
                </p>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                  Network Display Name
                </label>
                <div className="relative">
                  <Server className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6c7486]" />
                  <input
                    type="text"
                    required
                    value={serverName}
                    onChange={(e) => setServerName(e.target.value)}
                    placeholder="OrbitalSMP"
                    className="w-full rounded-xl glass-input pl-10 pr-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                  Panel Host / Domain
                </label>
                <input
                  type="text"
                  required
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value)}
                  placeholder="mod.orbitalsmp.com"
                  className="w-full rounded-xl glass-input px-3.5 py-2.5 font-mono text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                  Super Admin Email
                </label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6c7486]" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="admin@orbitalsmp.com"
                    className="w-full rounded-xl glass-input pl-10 pr-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                  Super Admin Password (min 8 chars)
                </label>
                <div className="relative">
                  <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6c7486]" />
                  <input
                    type="password"
                    minLength={8}
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Create a strong password…"
                    className="w-full rounded-xl glass-input pl-10 pr-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>
              <PillButton
                type="submit"
                variant="primary"
                size="lg"
                loading={busy}
                className="w-full"
                rightIcon={<ArrowRight className="h-4 w-4" />}
              >
                Bootstrap Workstation
              </PillButton>
              {serverExists && (
                <button
                  type="button"
                  onClick={() => setActiveMode('login')}
                  className="w-full text-center text-xs text-[#a1a8b8] hover:text-white cursor-pointer"
                >
                  Already initialized? Sign in →
                </button>
              )}
            </form>
          ) : (
            /* STAFF SIGN-IN (PASSWORD / EMAIL OTP / PASSKEY) */
            <div className="space-y-4">
              {/* Method Switcher */}
              <div className="grid grid-cols-3 gap-1 rounded-full border border-white/[0.08] bg-white/[0.025] p-1">
                {[
                  { id: 'password' as const, label: 'Password', icon: KeyRound },
                  { id: 'otp' as const, label: 'Email Code', icon: Mail },
                  { id: 'passkey' as const, label: 'Passkey', icon: Fingerprint },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = authTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        setAuthTab(tab.id);
                        setError(null);
                      }}
                      className={`flex items-center justify-center gap-1.5 rounded-full py-1.5 text-xs font-medium transition-all cursor-pointer ${
                        active
                          ? 'bg-white/[0.1] text-white shadow-sm'
                          : 'text-[#6c7486] hover:text-[#d6dbe6]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {authTab === 'password' && (
                <form onSubmit={handlePasswordLogin} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                      Staff Email
                    </label>
                    <div className="relative">
                      <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6c7486]" />
                      <input
                        type="email"
                        required
                        autoComplete="username"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="staff@orbitalsmp.com"
                        className="w-full rounded-xl glass-input pl-10 pr-3.5 py-2.5 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6c7486]" />
                      <input
                        type="password"
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••••••"
                        className="w-full rounded-xl glass-input pl-10 pr-3.5 py-2.5 text-sm"
                      />
                    </div>
                  </div>
                  <PillButton
                    type="submit"
                    variant="primary"
                    size="lg"
                    loading={busy}
                    className="w-full mt-1"
                    rightIcon={<ArrowRight className="h-4 w-4" />}
                  >
                    Sign In to Workstation
                  </PillButton>
                </form>
              )}

              {authTab === 'otp' &&
                (!otpSent ? (
                  <form onSubmit={handleSendOtp} className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                        Staff Email
                      </label>
                      <div className="relative">
                        <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#6c7486]" />
                        <input
                          type="email"
                          required
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder="staff@orbitalsmp.com"
                          className="w-full rounded-xl glass-input pl-10 pr-3.5 py-2.5 text-sm"
                        />
                      </div>
                    </div>
                    <PillButton
                      type="submit"
                      variant="primary"
                      size="lg"
                      loading={busy}
                      className="w-full"
                      rightIcon={<ArrowRight className="h-4 w-4" />}
                    >
                      Send 6-Digit Code
                    </PillButton>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-3.5">
                    <div>
                      <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                        6-Digit Verification Code
                      </label>
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        autoFocus
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="000000"
                        className="w-full rounded-xl glass-input px-4 py-2.5 text-center font-mono text-lg tracking-[0.35em]"
                      />
                    </div>
                    <PillButton
                      type="submit"
                      variant="primary"
                      size="lg"
                      loading={busy}
                      className="w-full"
                    >
                      Verify & Enter
                    </PillButton>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpSent(false);
                        setOtpCode('');
                      }}
                      className="w-full text-center text-xs text-[#6c7486] hover:text-white cursor-pointer"
                    >
                      Use a different email
                    </button>
                  </form>
                ))}

              {authTab === 'passkey' && (
                <div className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#a1a8b8] mb-1.5">
                      Staff Email (optional for discoverable passkeys)
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="Leave blank for resident passkey…"
                      className="w-full rounded-xl glass-input px-3.5 py-2.5 text-sm"
                    />
                  </div>
                  <PillButton
                    variant="indigo"
                    size="lg"
                    loading={busy}
                    icon={<Fingerprint className="h-4 w-4" />}
                    onClick={handlePasskeyLogin}
                    className="w-full"
                  >
                    Authenticate with Passkey
                  </PillButton>
                </div>
              )}

              <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between text-[11px] text-[#6c7486]">
                <button
                  type="button"
                  onClick={() => navigate('/portal')}
                  className="hover:text-[#a1a8b8] transition-colors cursor-pointer"
                >
                  Player Appeal Portal →
                </button>
                {!serverExists && (
                  <button
                    type="button"
                    onClick={() => setActiveMode('register')}
                    className="text-indigo-400 hover:text-indigo-300 cursor-pointer"
                  >
                    First-time setup
                  </button>
                )}
              </div>
            </div>
          )}
        </GlassPanel>

        <p className="mt-5 text-center font-mono text-[10px] text-[#6c7486]">
          OrbitalSMP · Powered by self-hosted modl-go (AGPL-3.0, credits: modl.gg)
        </p>
      </div>
    </div>
  );
}
