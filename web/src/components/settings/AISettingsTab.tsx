import React, { useEffect, useState } from 'react';
import {
  Bot,
  CheckCircle2,
  KeyRound,
  Save,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useWorkstation } from '../../lib/context';
import { GlassSelect, GlassSwitch } from '../ui/Controls';
import { PillButton } from '../ui/PillButton';
import { GlassPanel, StatusPill } from '../ui/Primitives';

const AI_PROVIDER_OPTIONS = [
  { value: 'gemini', label: 'Google Gemini API' },
  { value: 'openai', label: 'OpenAI-Compatible (Custom Base URL)' },
];

export function AISettingsTab() {
  const { punishmentTypes, toast } = useWorkstation();

  // Provider credentials
  const [creds, setCreds] = useState({
    configured: false,
    provider: 'gemini',
    baseUrl: '',
    model: 'gemini-2.5-flash-lite',
    systemPrompt: '',
    maskedKey: '',
    source: 'none',
  });
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingCreds, setSavingCreds] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
    latencyMs?: number;
  } | null>(null);

  // AI Moderation toggles & punishment configs
  const [enableAiReview, setEnableAiReview] = useState(true);
  const [enableAutomatedActions, setEnableAutomatedActions] = useState(false);
  const [aiConfigs, setAiConfigs] = useState<
    Record<string, { id: string; name: string; aiDescription: string; enabled: boolean }>
  >({});
  const [savingMod, setSavingMod] = useState(false);

  useEffect(() => {
    apiFetch<any>('/v1/panel/settings/ai-credentials')
      .then((res) => {
        if (res) {
          setCreds({
            configured: Boolean(res.configured),
            provider: res.provider || 'gemini',
            baseUrl: res.baseUrl || '',
            model:
              res.model ||
              (res.provider === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash-lite'),
            systemPrompt: res.systemPrompt || '',
            maskedKey: res.maskedKey || '',
            source: res.source || 'none',
          });
        }
      })
      .catch(() => {});

    apiFetch<any>('/v1/panel/settings/ai-moderation')
      .then((res) => {
        if (res) {
          setEnableAiReview(Boolean(res.enableAiReview ?? true));
          setEnableAutomatedActions(Boolean(res.enableAutomatedActions ?? false));
          setAiConfigs(res.aiPunishmentConfigs || {});
        }
      })
      .catch(() => {});
  }, []);

  const handleSaveCreds = async (clearKey = false) => {
    setSavingCreds(true);
    setTestResult(null);
    try {
      const body: Record<string, any> = {
        provider: creds.provider,
        baseUrl: creds.baseUrl,
        model: creds.model,
        systemPrompt: creds.systemPrompt,
        clearKey,
      };
      if (!clearKey && apiKeyInput.trim()) {
        body.apiKey = apiKeyInput.trim();
      }
      const res = await apiFetch<any>('/v1/panel/settings/ai-credentials', {
        method: 'PATCH',
        body,
      });
      setCreds({
        configured: Boolean(res.configured),
        provider: res.provider || creds.provider,
        baseUrl: res.baseUrl || '',
        model: res.model || creds.model,
        systemPrompt: res.systemPrompt || '',
        maskedKey: res.maskedKey || '',
        source: res.source || 'panel',
      });
      setApiKeyInput('');
      toast({
        title: clearKey ? 'AI API key cleared' : 'AI Provider credentials saved',
      });
    } catch (err: any) {
      toast({ title: 'Could not save credentials', description: err?.message, tone: 'error' });
    } finally {
      setSavingCreds(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const body: Record<string, any> = {
        provider: creds.provider,
        baseUrl: creds.baseUrl,
        model: creds.model,
      };
      if (apiKeyInput.trim()) body.apiKey = apiKeyInput.trim();
      const res = await apiFetch<any>('/v1/panel/settings/ai-credentials/test', {
        method: 'POST',
        body,
      });
      if (!res?.success) {
        setTestResult({
          ok: false,
          message: res?.error || 'Connection failed',
          latencyMs: res?.latencyMs,
        });
      } else {
        setTestResult({
          ok: true,
          message: `Connected! Model replied: "${String(res.reply || 'OK').slice(0, 64)}"`,
          latencyMs: res?.latencyMs,
        });
      }
    } catch (err: any) {
      setTestResult({ ok: false, message: err?.message || 'Test request failed' });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveModeration = async () => {
    setSavingMod(true);
    try {
      await apiFetch('/v1/panel/settings/ai-moderation', {
        method: 'PATCH',
        body: {
          enableAiReview,
          enableAutomatedActions,
          aiPunishmentConfigs: aiConfigs,
        },
      });
      toast({ title: 'AI Moderation policy saved' });
    } catch (err: any) {
      toast({ title: 'Save failed', description: err?.message, tone: 'error' });
    } finally {
      setSavingMod(false);
    }
  };

  const togglePunishmentForAI = (ordinal: number, name: string, defaultDesc?: string) => {
    const key = String(ordinal);
    setAiConfigs((prev) => {
      const existing = prev[key];
      if (existing) {
        return {
          ...prev,
          [key]: { ...existing, enabled: !existing.enabled },
        };
      }
      return {
        ...prev,
        [key]: {
          id: key,
          name,
          aiDescription: defaultDesc || `Apply ${name} when chat/report matches rule criteria.`,
          enabled: true,
        },
      };
    });
  };

  return (
    <div className="space-y-5">
      {/* Provider & Credentials Card */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-indigo-500/16 border border-indigo-400/30 text-indigo-300">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                AI Moderation Provider & Credentials
              </h3>
              <p className="text-xs text-[#636b7d]">
                Supports Google Gemini or any OpenAI-compatible endpoint (OpenRouter, vLLM, Ollama, LiteLLM).
              </p>
            </div>
          </div>

          <StatusPill tone={creds.configured ? 'emerald' : 'amber'} dot>
            {creds.configured
              ? `Configured (${creds.maskedKey})`
              : 'Heuristic Fallback'}
          </StatusPill>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs text-[#98a0b3] mb-1.5">Provider</label>
            <GlassSelect
              value={creds.provider}
              onChange={(p) => {
                setCreds((prev) => ({
                  ...prev,
                  provider: p,
                  model:
                    p === 'openai' && prev.model.startsWith('gemini-')
                      ? 'gpt-4o-mini'
                      : p === 'gemini' && prev.model === 'gpt-4o-mini'
                        ? 'gemini-2.5-flash-lite'
                        : prev.model,
                }));
              }}
              options={AI_PROVIDER_OPTIONS}
              size="md"
              className="w-full"
            />
          </div>

          <div>
            <label className="block text-xs text-[#98a0b3] mb-1.5">Model ID</label>
            <input
              type="text"
              value={creds.model}
              onChange={(e) => setCreds({ ...creds, model: e.target.value })}
              placeholder={
                creds.provider === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash-lite'
              }
              className="w-full h-9 rounded-xl glass-input px-3.5 font-mono text-xs"
            />
          </div>
        </div>

        {creds.provider === 'openai' && (
          <div>
            <label className="block text-xs text-[#98a0b3] mb-1.5">
              OpenAI-Compatible Base URL
            </label>
            <input
              type="url"
              value={creds.baseUrl}
              onChange={(e) => setCreds({ ...creds, baseUrl: e.target.value })}
              placeholder="https://api.openai.com/v1 or https://ai.orbitalsmp.com/v1"
              className="w-full h-9 rounded-xl glass-input px-3.5 font-mono text-xs"
            />
          </div>
        )}

        <div>
          <label className="block text-xs text-[#98a0b3] mb-1.5">API Key</label>
          <div className="relative">
            <KeyRound className="absolute left-3.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#636b7d]" />
            <input
              type="password"
              autoComplete="off"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={
                creds.configured
                  ? `Saved (${creds.maskedKey}) — leave blank to keep current key`
                  : 'Paste your Gemini or OpenAI-compatible API key…'
              }
              className="w-full h-9 rounded-xl glass-input pl-9 pr-3.5 font-mono text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs text-[#98a0b3] mb-1.5">
            Custom Server Rules / System Prompt Context (optional)
          </label>
          <textarea
            rows={3}
            value={creds.systemPrompt}
            onChange={(e) => setCreds({ ...creds, systemPrompt: e.target.value })}
            placeholder="Add OrbitalSMP-specific chat rules, tolerated banter vs zero-tolerance slurs/advertising…"
            className="w-full rounded-xl glass-input px-3.5 py-2.5 text-xs"
          />
        </div>

        {testResult && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border-l-2 glass-well px-3.5 py-2.5 text-xs ${
              testResult.ok
                ? 'border-l-emerald-400 text-emerald-200'
                : 'border-l-red-400 text-red-200'
            }`}
          >
            <span className="flex items-center gap-2">
              {testResult.ok && <CheckCircle2 className="h-4 w-4 text-emerald-400" />}
              <span>{testResult.message}</span>
            </span>
            {typeof testResult.latencyMs === 'number' && (
              <span className="font-mono text-[11px] opacity-85 tabular-nums">
                {testResult.latencyMs} ms
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <PillButton
            variant="primary"
            size="sm"
            loading={savingCreds}
            icon={<Save className="h-3.5 w-3.5" />}
            onClick={() => handleSaveCreds(false)}
          >
            Save Credentials
          </PillButton>
          <PillButton
            variant="indigo"
            size="sm"
            loading={testing}
            icon={<Zap className="h-3.5 w-3.5" />}
            onClick={handleTestConnection}
          >
            Test Connection
          </PillButton>
          {creds.configured && creds.source === 'panel' && (
            <PillButton
              variant="danger"
              size="sm"
              loading={savingCreds}
              icon={<Trash2 className="h-3.5 w-3.5" />}
              onClick={() => handleSaveCreds(true)}
            >
              Clear Key
            </PillButton>
          )}
        </div>
      </GlassPanel>

      {/* Auto-Review & Sanction Catalog Card */}
      <GlassPanel className="p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Automated Triage & Sanction Mapping
            </h3>
            <p className="text-xs text-[#636b7d]">
              Choose which OrbitalSMP sanctions AI can recommend on incoming /report tickets
            </p>
          </div>
          <PillButton
            variant="primary"
            size="sm"
            loading={savingMod}
            icon={<Sparkles className="h-3.5 w-3.5" />}
            onClick={handleSaveModeration}
          >
            Save Policy
          </PillButton>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div
            onClick={() => setEnableAiReview((v) => !v)}
            className="flex items-center justify-between gap-3 rounded-xl glass-well p-3.5 cursor-pointer hover:bg-white/[0.04] transition-colors"
          >
            <div>
              <div className="text-xs font-semibold text-white">
                Auto-Analyze Incoming Reports
              </div>
              <div className="text-[11px] text-[#636b7d]">
                Generate AI Verdict briefs automatically on new player reports
              </div>
            </div>
            <GlassSwitch
              checked={enableAiReview}
              onChange={setEnableAiReview}
              ariaLabel="Auto-Analyze Incoming Reports"
            />
          </div>

          <div
            onClick={() => setEnableAutomatedActions((v) => !v)}
            className="flex items-center justify-between gap-3 rounded-xl glass-well p-3.5 cursor-pointer hover:bg-white/[0.04] transition-colors"
          >
            <div>
              <div className="text-xs font-semibold text-white">
                High-Confidence Auto-Enforcement
              </div>
              <div className="text-[11px] text-[#636b7d]">
                Allow high-confidence AI verdicts to apply mutes automatically
              </div>
            </div>
            <GlassSwitch
              checked={enableAutomatedActions}
              onChange={setEnableAutomatedActions}
              ariaLabel="High-Confidence Auto-Enforcement"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          {punishmentTypes
            .filter((pt) => pt.ordinal >= 6)
            .map((pt) => {
              const key = String(pt.ordinal);
              const cfg = aiConfigs[key];
              const active = Boolean(cfg?.enabled);
              return (
                <div
                  key={pt.ordinal}
                  className={`rounded-xl p-3 space-y-2 transition-colors ${
                    active
                      ? 'border border-indigo-400/35 bg-indigo-500/[0.08]'
                      : 'glass-well'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono text-[10.5px] text-indigo-300 tabular-nums">
                        #{pt.ordinal}
                      </span>
                      <span className="truncate text-xs font-semibold text-white">
                        {pt.name}
                      </span>
                      <StatusPill tone="neutral">{pt.category}</StatusPill>
                    </div>
                    <GlassSwitch
                      checked={active}
                      onChange={() =>
                        togglePunishmentForAI(
                          pt.ordinal,
                          pt.name,
                          pt.staffDescription,
                        )
                      }
                      ariaLabel={`Enable AI recommendation for ${pt.name}`}
                    />
                  </div>
                  {active && (
                    <input
                      type="text"
                      value={cfg?.aiDescription || ''}
                      onChange={(e) =>
                        setAiConfigs((prev) => ({
                          ...prev,
                          [key]: {
                            ...prev[key],
                            aiDescription: e.target.value,
                          },
                        }))
                      }
                      placeholder="When should AI recommend this sanction?"
                      className="w-full h-7 rounded-lg glass-input px-2.5 text-[11px]"
                    />
                  )}
                </div>
              );
            })}
        </div>
      </GlassPanel>
    </div>
  );
}
