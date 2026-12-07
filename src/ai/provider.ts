import type { CalibrationReport } from '../engine/calibration';
import { simulateTwinTimeline } from '../engine/engine';
import { PRESET_EXPERIMENTS, type ExperimentEvaluation } from '../engine/experiments';
import type { HabitPattern } from '../engine/patterns';
import { DailyLogSchema } from '../engine/schema';
import type { ActivityType, DailyLog, SystemId, TwinDaySnapshot } from '../engine/types';
import {
  evaluateCopilotGuardrails,
  sanitizeModelOutput,
  STRICT_COPILOT_ROLE,
  wrapUntrustedUserQuery,
} from './guardrails';
import {
  buildDraftFromVibeChips,
  parseFreeTextToDraft,
  summarizeDailyLogDraft,
  type ParsedFreeTextResult,
  type VibeCheckInSelection,
} from './parser';
import { checkSafetyRedFlags } from './safety';

export type AiAdapterKind = 'none' | 'gemini' | 'ollama';
export type PreferredAiProvider = 'gemini' | 'ollama';

export interface OllamaConfig {
  baseUrl: string;
  preferredModel: string | null;
}

export interface AiEngineConfig {
  provider: PreferredAiProvider;
  geminiModel: string;
  geminiApiKey: string;
  ollamaBaseUrl: string;
  ollamaModel: string | null;
}

export interface AiStatus {
  activeAdapter: AiAdapterKind;
  geminiAvailable: boolean;
  geminiViaProxy: boolean;
  geminiModel: string;
  ollamaAvailable: boolean;
  ollamaModel: string | null;
  availableModels: string[];
  baseUrl: string;
  errorHint: string | null;
  webgpuSupported: boolean;
  checkedAt: string;
}

export interface TwinAskContext {
  latest: TwinDaySnapshot;
  recentDays: TwinDaySnapshot[];
}

export interface TwinCopilotContext extends TwinAskContext {
  activeScreen?: string;
  selectedSystem?: SystemId;
  viewMode?: 'inside' | 'outside';
  patterns?: HabitPattern[];
  calibration?: CalibrationReport;
  experiments?: ExperimentEvaluation[];
  logs?: DailyLog[];
}

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface DraftImpactSummary {
  draft: DailyLog;
  summaryItems: string[];
  simulatedSnapshot: TwinDaySnapshot;
  recoveryDelta: number;
  hrvDelta: number;
  sleepDebtDelta: number;
  topSystemShifts: { systemId: SystemId; name: string; score: number; delta: number }[];
}

export interface CopilotReply {
  text: string;
  providerUsed: AiAdapterKind;
  modelUsed: string | null;
  blockedByGuardrail?: boolean;
  draftImpact?: DraftImpactSummary;
  suggestedQuickReplies?: string[];
}

export interface CounterfactualSuggestion {
  sleepHours: number;
  caffeineHour: number;
  sittingHours: number;
  activeMinutes: number;
  activityType: ActivityType;
  waterLiters: number;
  stress: number;
  explanation: string;
  providerUsed: AiAdapterKind;
}

const AI_CONFIG_STORAGE_KEY = 'bodyverse-ai-config-v2';
const OLLAMA_CONFIG_STORAGE_KEY = 'bodyverse-ollama-config-v1';
export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';

export const GEMINI_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  'gemini-2.5-pro',
] as const;

export function isLocalOllamaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function normalizeLocalOllamaUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (!isLocalOllamaUrl(trimmed)) {
    throw new Error('Only local Ollama URLs are allowed (http://localhost:11434 or http://127.0.0.1:11434).');
  }
  return trimmed;
}

export function getAiEngineConfig(): AiEngineConfig {
  const defaults: AiEngineConfig = {
    provider: 'gemini',
    geminiModel: DEFAULT_GEMINI_MODEL,
    geminiApiKey: '',
    ollamaBaseUrl: DEFAULT_OLLAMA_BASE_URL,
    ollamaModel: null,
  };
  if (typeof window === 'undefined') return defaults;

  try {
    const raw = window.localStorage.getItem(AI_CONFIG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AiEngineConfig>;
      return {
        provider: parsed.provider === 'ollama' ? 'ollama' : 'gemini',
        geminiModel:
          typeof parsed.geminiModel === 'string' &&
          parsed.geminiModel.trim() &&
          parsed.geminiModel.trim() !== 'gemini-2.5-flash'
            ? parsed.geminiModel.trim()
            : DEFAULT_GEMINI_MODEL,
        geminiApiKey: typeof parsed.geminiApiKey === 'string' ? parsed.geminiApiKey.trim() : '',
        ollamaBaseUrl:
          typeof parsed.ollamaBaseUrl === 'string' && isLocalOllamaUrl(parsed.ollamaBaseUrl)
            ? parsed.ollamaBaseUrl.replace(/\/+$/, '')
            : DEFAULT_OLLAMA_BASE_URL,
        ollamaModel:
          typeof parsed.ollamaModel === 'string' && parsed.ollamaModel.trim()
            ? parsed.ollamaModel.trim()
            : null,
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return defaults;
}

export function saveAiEngineConfig(patch: Partial<AiEngineConfig>): AiEngineConfig {
  const current = getAiEngineConfig();
  const nextOllamaBase =
    patch.ollamaBaseUrl !== undefined
      ? normalizeLocalOllamaUrl(patch.ollamaBaseUrl)
      : current.ollamaBaseUrl;
  const next: AiEngineConfig = {
    provider: patch.provider ?? current.provider,
    geminiModel:
      patch.geminiModel !== undefined && patch.geminiModel.trim()
        ? patch.geminiModel.trim()
        : current.geminiModel,
    geminiApiKey:
      patch.geminiApiKey !== undefined ? patch.geminiApiKey.trim() : current.geminiApiKey,
    ollamaBaseUrl: nextOllamaBase,
    ollamaModel:
      patch.ollamaModel !== undefined
        ? patch.ollamaModel && patch.ollamaModel.trim()
          ? patch.ollamaModel.trim()
          : null
        : current.ollamaModel,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage errors
    }
  }
  return next;
}

export function getOllamaConfig(): OllamaConfig {
  const cfg = getAiEngineConfig();
  if (typeof window !== 'undefined') {
    try {
      const legacy = window.localStorage.getItem(OLLAMA_CONFIG_STORAGE_KEY);
      if (legacy && !window.localStorage.getItem(AI_CONFIG_STORAGE_KEY)) {
        const parsed = JSON.parse(legacy) as Partial<OllamaConfig>;
        return {
          baseUrl:
            typeof parsed.baseUrl === 'string' && isLocalOllamaUrl(parsed.baseUrl)
              ? parsed.baseUrl.replace(/\/+$/, '')
              : DEFAULT_OLLAMA_BASE_URL,
          preferredModel:
            typeof parsed.preferredModel === 'string' && parsed.preferredModel.trim()
              ? parsed.preferredModel.trim()
              : null,
        };
      }
    } catch {
      // Ignore
    }
  }
  return { baseUrl: cfg.ollamaBaseUrl, preferredModel: cfg.ollamaModel };
}

export function saveOllamaConfig(patch: Partial<OllamaConfig>): OllamaConfig {
  const updated = saveAiEngineConfig({
    ...(patch.baseUrl !== undefined ? { ollamaBaseUrl: patch.baseUrl } : {}),
    ...(patch.preferredModel !== undefined ? { ollamaModel: patch.preferredModel } : {}),
  });
  return { baseUrl: updated.ollamaBaseUrl, preferredModel: updated.ollamaModel };
}

function buildCompactContext(ctx: TwinAskContext): string {
  const { latest, recentDays } = ctx;
  const sysList = (Object.keys(latest.systems) as SystemId[])
    .map((id) => `${id}:${Math.round(latest.systems[id].score)}(${latest.systems[id].band},${latest.systems[id].trend})`)
    .join(', ');
  const recent = recentDays
    .slice(-7)
    .map(
      (s) =>
        `${s.date}: rec=${Math.round(s.vitals.recovery)}, sleep=${s.log.sleep.durationHours}h, debt=${s.vitals.sleepDebtHours.toFixed(1)}h, hrv=${Math.round(s.vitals.hrvEst)}, stress=${s.log.mind.stress}/10`,
    )
    .join('\n');

  return [
    `Active date: ${latest.date}${latest.isProjected ? ' (projected)' : ''}`,
    `Vitals: recovery=${Math.round(latest.vitals.recovery)}/100, energy=${Math.round(latest.vitals.energy)}/100, rhr=${Math.round(latest.vitals.restingHrEst)}bpm, hrv=${Math.round(latest.vitals.hrvEst)}ms, sleepDebt=${latest.vitals.sleepDebtHours.toFixed(1)}h`,
    `Systems: ${sysList}`,
    `External: posture=${Math.round(latest.external.postureScore)}/100, fullness=${Math.round(latest.external.muscleFullness)}/100, freshness=${Math.round(latest.external.freshnessProxy)}/100, weightTrend=${latest.external.weightTrendKg >= 0 ? '+' : ''}${latest.external.weightTrendKg.toFixed(2)}kg`,
    `Top drivers on ${latest.date}: ${latest.contributions
      .slice()
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 6)
      .map((c) => `${c.habitLabel} -> ${c.systemId} (${c.delta >= 0 ? '+' : ''}${c.delta.toFixed(1)}, ${c.dayOffset === 0 ? 'today' : `${c.dayOffset}d`})`)
      .join('; ')}`,
    `Recent days:\n${recent}`,
  ].join('\n');
}

function buildRichContext(ctx: TwinCopilotContext): string {
  const parts = [buildCompactContext(ctx)];

  if (ctx.activeScreen || ctx.selectedSystem || ctx.viewMode) {
    parts.push(
      `UI Focus: screen=${ctx.activeScreen ?? 'twin'}, selectedSystem=${ctx.selectedSystem ?? 'none'}, plateView=${ctx.viewMode ?? 'inside'}`,
    );
  }

  if (ctx.selectedSystem && ctx.latest.systems[ctx.selectedSystem]) {
    const sys = ctx.latest.systems[ctx.selectedSystem];
    parts.push(
      `Selected system (${sys.name}): score=${Math.round(sys.score)}/100 (${sys.band}), reason="${sys.reason}", leverage="${sys.whatChangesIt}"`,
    );
  }

  if (ctx.patterns && ctx.patterns.length > 0) {
    const topPatterns = ctx.patterns
      .slice(0, 3)
      .map((p) => `${p.xLabel} vs ${p.yLabel}: r=${p.r.toFixed(2)} (n=${p.sampleSize})`)
      .join('; ');
    parts.push(`Observed correlations (not causation alone): ${topPatterns}`);
  }

  if (ctx.calibration) {
    parts.push(
      `Calibration (${ctx.calibration.confidence}): sleep=${ctx.calibration.sleepSensitivity.toFixed(2)}x, caffeine=${ctx.calibration.caffeineSensitivity.toFixed(2)}x, stress=${ctx.calibration.stressSensitivity.toFixed(2)}x, strain=${ctx.calibration.trainingStrainSensitivity.toFixed(2)}x`,
    );
  }

  if (ctx.experiments && ctx.experiments.length > 0) {
    const expSummary = ctx.experiments
      .slice(0, 3)
      .map(
        (e) =>
          `${e.experiment.title}: ${e.daysAdherent}/${e.daysTracked} adherent${e.effectDelta !== null ? ` (${e.effectDelta >= 0 ? '+' : ''}${e.effectDelta} recovery)` : ''}`,
      )
      .join('; ');
    parts.push(`Active self-experiments: ${expSummary}`);
  }

  return parts.join('\n');
}

export async function detectAiStatus(configOverride?: Partial<AiEngineConfig>): Promise<AiStatus> {
  const cfg = { ...getAiEngineConfig(), ...configOverride };
  const webgpuSupported = typeof navigator !== 'undefined' && 'gpu' in navigator;

  let geminiViaProxy = false;
  let proxyDefaultModel = DEFAULT_GEMINI_MODEL;

  if (typeof fetch === 'function' && typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/gemini/status', {
        method: 'GET',
        signal: AbortSignal.timeout(1500),
      });
      if (res.ok) {
        const data = (await res.json()) as { configured?: boolean; defaultModel?: string };
        geminiViaProxy = Boolean(data.configured);
        if (data.defaultModel) proxyDefaultModel = data.defaultModel;
      }
    } catch {
      geminiViaProxy = false;
    }
  }

  const geminiModel = cfg.geminiModel || proxyDefaultModel;
  const geminiAvailable = geminiViaProxy || cfg.geminiApiKey.length > 0;

  let ollamaAvailable = false;
  let ollamaModel: string | null = null;
  let availableModels: string[] = [];
  let errorHint: string | null = null;

  // Only probe local Ollama if user explicitly chose Ollama (avoids noisy localhost errors when using Gemini API)
  if (cfg.provider === 'ollama') {
    const baseUrl = isLocalOllamaUrl(cfg.ollamaBaseUrl) ? cfg.ollamaBaseUrl : DEFAULT_OLLAMA_BASE_URL;
    try {
      const res = await fetch(`${baseUrl}/api/tags`, {
        method: 'GET',
        signal: AbortSignal.timeout(2000),
      });
      if (res.ok) {
        const data = (await res.json()) as { models?: { name?: string }[] };
        availableModels = (data.models ?? [])
          .map((m) => m.name)
          .filter((n): n is string => typeof n === 'string' && n.length > 0);
        if (availableModels.length > 0) {
          ollamaAvailable = true;
          ollamaModel =
            cfg.ollamaModel && availableModels.includes(cfg.ollamaModel)
              ? cfg.ollamaModel
              : (cfg.ollamaModel ?? availableModels[0]!);
        } else {
          errorHint = 'Ollama is running locally, but no models are pulled yet.';
        }
      } else {
        errorHint = `Local Ollama responded with HTTP ${res.status}.`;
      }
    } catch {
      ollamaAvailable = false;
      errorHint = `Local Ollama not detected at ${baseUrl}.`;
    }
  } else if (!geminiAvailable) {
    errorHint = 'Add a Gemini API key in Settings or .env.local to activate Gemini responses.';
  }

  const activeAdapter: AiAdapterKind =
    cfg.provider === 'gemini'
      ? geminiAvailable
        ? 'gemini'
        : 'none'
      : ollamaAvailable
        ? 'ollama'
        : geminiAvailable
          ? 'gemini'
          : 'none';

  return {
    activeAdapter,
    geminiAvailable,
    geminiViaProxy,
    geminiModel,
    ollamaAvailable,
    ollamaModel,
    availableModels,
    baseUrl: cfg.ollamaBaseUrl,
    errorHint,
    webgpuSupported,
    checkedAt: new Date().toISOString(),
  };
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch?.[1]) {
      return JSON.parse(fenceMatch[1]);
    }
    const firstBrace = trimmed.indexOf('{');
    const lastBrace = trimmed.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('No valid JSON found in model response');
  }
}

function extractGeminiCandidateText(payload: unknown): string {
  const obj = payload as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };
  const parts = obj.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? '').join('');
}

async function callGeminiEndpoint(params: {
  status: AiStatus;
  systemInstruction: string;
  contents: { role: 'user' | 'model'; parts: { text: string }[] }[];
  onToken?: (partial: string) => void;
  jsonMode?: boolean;
  signal?: AbortSignal;
}): Promise<string> {
  const cfg = getAiEngineConfig();
  const model = params.status.geminiModel || cfg.geminiModel || DEFAULT_GEMINI_MODEL;
  const stream = Boolean(params.onToken) && !params.jsonMode;
  const timeoutSignal = AbortSignal.timeout(45000);
  const combinedSignal = params.signal
    ? AbortSignal.any([params.signal, timeoutSignal])
    : timeoutSignal;

  const requestBody = {
    model,
    stream,
    systemInstruction: {
      role: 'system',
      parts: [{ text: params.systemInstruction }],
    },
    contents: params.contents,
    generationConfig: {
      temperature: params.jsonMode ? 0.1 : 0.25,
      maxOutputTokens: params.jsonMode ? 900 : 600,
      ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
    },
  };

  let res: Response | null = null;
  if (params.status.geminiViaProxy || !cfg.geminiApiKey) {
    res = await fetch('/api/gemini/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cfg.geminiApiKey ? { 'x-client-gemini-key': cfg.geminiApiKey } : {}),
      },
      signal: combinedSignal,
      body: JSON.stringify(requestBody),
    });
  } else {
    const safeModel = encodeURIComponent(model);
    const action = stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
    const glUrl = `https://generativelanguage.googleapis.com/v1beta/models/${safeModel}:${action}`;
    const vertexUrl = `https://aiplatform.googleapis.com/v1/publishers/google/models/${safeModel}:${action}`;
    const endpoints = cfg.geminiApiKey.startsWith('AQ.') ? [vertexUrl, glUrl] : [glUrl, vertexUrl];
    for (const endpoint of endpoints) {
      const attempt = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cfg.geminiApiKey,
        },
        signal: combinedSignal,
        body: JSON.stringify({
          systemInstruction: requestBody.systemInstruction,
          contents: requestBody.contents,
          generationConfig: requestBody.generationConfig,
        }),
      });
      res = attempt;
      if (attempt.ok || (attempt.status !== 401 && attempt.status !== 403 && attempt.status !== 404)) {
        break;
      }
    }
  }

  if (!res || !res.ok) {
    const errText = res ? await res.text() : 'No response';
    throw new Error(`Gemini API ${res?.status ?? 500}: ${errText.slice(0, 180)}`);
  }

  if (stream && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let full = '';
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const jsonPart = trimmed.slice(5).trim();
        if (!jsonPart || jsonPart === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonPart);
          const chunkText = extractGeminiCandidateText(parsed);
          if (chunkText) {
            full += chunkText;
            params.onToken?.(full);
          }
        } catch {
          // Ignore partial SSE chunk
        }
      }
    }
    return full.trim();
  }

  const data = (await res.json()) as unknown;
  return extractGeminiCandidateText(data).trim();
}

async function streamOllamaMessages(
  baseUrl: string,
  model: string,
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
  options?: {
    onToken?: (partial: string) => void;
    formatJson?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  },
): Promise<string> {
  if (!isLocalOllamaUrl(baseUrl)) {
    throw new Error('Blocked non-local Ollama URL');
  }
  const timeoutMs = options?.timeoutMs ?? 45000;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = options?.signal
    ? AbortSignal.any([options.signal, timeoutSignal])
    : timeoutSignal;

  const res = await fetch(`${baseUrl}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: combinedSignal,
    body: JSON.stringify({
      model,
      stream: true,
      ...(options?.formatJson ? { format: 'json' } : {}),
      messages,
    }),
  });

  if (!res.ok || !res.body) {
    throw new Error(`Ollama returned ${res.status}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let full = '';
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const parsed = JSON.parse(trimmed) as { message?: { content?: string }; response?: string };
        const chunk = parsed.message?.content ?? parsed.response ?? '';
        if (chunk) {
          full += chunk;
          options?.onToken?.(full);
        }
      } catch {
        // Ignore partial NDJSON frame
      }
    }
  }
  return full.trim();
}

async function runActiveModelChat(params: {
  status: AiStatus;
  systemPrompt: string;
  messages: ChatTurn[];
  onToken?: (partial: string) => void;
  jsonMode?: boolean;
  signal?: AbortSignal;
}): Promise<{ text: string; providerUsed: AiAdapterKind; modelUsed: string | null }> {
  const { status, systemPrompt, messages, onToken, jsonMode, signal } = params;

  if (status.activeAdapter === 'gemini' && status.geminiAvailable) {
    const text = await callGeminiEndpoint({
      status,
      systemInstruction: systemPrompt,
      contents: messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.role === 'user' ? wrapUntrustedUserQuery(m.content) : m.content }],
      })),
      onToken,
      jsonMode,
      signal,
    });
    return {
      text: jsonMode ? text : sanitizeModelOutput(text),
      providerUsed: 'gemini',
      modelUsed: status.geminiModel,
    };
  }

  if (status.activeAdapter === 'ollama' && status.ollamaModel) {
    const text = await streamOllamaMessages(
      status.baseUrl,
      status.ollamaModel,
      [
        { role: 'system', content: systemPrompt },
        ...messages.map((m) => ({
          role: m.role,
          content: m.role === 'user' ? wrapUntrustedUserQuery(m.content) : m.content,
        })),
      ],
      { onToken, formatJson: jsonMode, signal },
    );
    return {
      text: jsonMode ? text : sanitizeModelOutput(text),
      providerUsed: 'ollama',
      modelUsed: status.ollamaModel,
    };
  }

  throw new Error('No AI model adapter active');
}

export async function testGeminiConnection(
  status: AiStatus,
): Promise<{ ok: boolean; reply: string }> {
  if (!status.geminiAvailable) {
    return {
      ok: false,
      reply: 'Gemini API is not configured yet. Add your key in Settings or .env.local.',
    };
  }
  try {
    const text = await callGeminiEndpoint({
      status,
      systemInstruction: STRICT_COPILOT_ROLE,
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: wrapUntrustedUserQuery(
                'Confirm in one short sentence that Bodyverse Twin Copilot is connected via Gemini API and locked to Bodyverse health twin topics.',
              ),
            },
          ],
        },
      ],
    });
    return {
      ok: true,
      reply: sanitizeModelOutput(text) || `Connected to Gemini (${status.geminiModel}).`,
    };
  } catch (err) {
    return {
      ok: false,
      reply: err instanceof Error ? err.message : 'Failed to connect to Gemini API.',
    };
  }
}

export async function testOllamaConnection(
  status: AiStatus,
): Promise<{ ok: boolean; reply: string }> {
  if (!status.ollamaAvailable || !status.ollamaModel) {
    return {
      ok: false,
      reply: status.errorHint ?? `Ollama is not running at ${status.baseUrl}.`,
    };
  }
  try {
    const reply = await streamOllamaMessages(
      status.baseUrl,
      status.ollamaModel,
      [
        { role: 'system', content: STRICT_COPILOT_ROLE },
        { role: 'user', content: wrapUntrustedUserQuery('Confirm Bodyverse twin connection in one sentence.') },
      ],
    );
    return {
      ok: true,
      reply: sanitizeModelOutput(reply) || `Connected to ${status.ollamaModel}.`,
    };
  } catch (err) {
    return {
      ok: false,
      reply:
        err instanceof Error
          ? `Failed to chat with ${status.ollamaModel}: ${err.message}`
          : 'Failed to reach local Ollama.',
    };
  }
}

export function answerTwinWithTemplate(question: string, ctx: TwinAskContext): string {
  const guard = evaluateCopilotGuardrails(question, { hasHistory: true });
  if (!guard.allowed && guard.refusalMessage) {
    return guard.refusalMessage;
  }

  const q = question.toLowerCase();
  const { latest, recentDays } = ctx;

  if (/\b(diagnos|disease|medication|pill|prescription|dosage|supplement)\b/.test(q)) {
    return 'Bodyverse models lifestyle patterns and does not provide medical diagnoses, medication, or supplement advice. Discuss clinical questions with a licensed clinician.';
  }

  if (/\b(blood\s+test|glucose|a1c|cholesterol|vitamin|cortisol\s+lab|thyroid)\b/.test(q)) {
    return 'Not enough data: Bodyverse tracks daily lifestyle logs and state-space estimates, not laboratory blood panels.';
  }

  if (/\b(nervous|stress|focus|screen|burnout)\b/.test(q)) {
    const nv = latest.systems.nervous;
    return `Nervous system is ${Math.round(nv.score)}/100 (${nv.band}, ${nv.trend} trend). ${nv.reason} Top lever: ${nv.whatChangesIt}`;
  }

  if (/\b(muscular|muscle|strength|sore|anabolism|protein)\b/.test(q)) {
    const mu = latest.systems.muscular;
    return `Muscular system is ${Math.round(mu.score)}/100 (${mu.band}, ${mu.trend} trend). ${mu.reason} ${mu.whatChangesIt}`;
  }

  if (/\b(digestive|gut|meal|food|fiber|alcohol|hydration|water)\b/.test(q)) {
    const dg = latest.systems.digestive;
    return `Digestive system is ${Math.round(dg.score)}/100 (${dg.band}, ${dg.trend} trend). ${dg.reason} ${dg.whatChangesIt}`;
  }

  if (/\b(respiratory|breath|lung|aerobic|vo2)\b/.test(q)) {
    const rp = latest.systems.respiratory;
    return `Respiratory system is ${Math.round(rp.score)}/100 (${rp.band}, ${rp.trend} trend). ${rp.reason} ${rp.whatChangesIt}`;
  }

  if (/\b(skeletal|bone|joint|sitting|sedentary)\b/.test(q)) {
    const sk = latest.systems.skeletal;
    return `Skeletal system is ${Math.round(sk.score)}/100 (${sk.band}, ${sk.trend} trend). ${sk.reason} ${sk.whatChangesIt}`;
  }

  if (/\b(sleep|debt|tired|fatigue|recovery)\b/.test(q)) {
    const topNeg = latest.contributions
      .filter((c) => c.delta < 0)
      .sort((a, b) => a.delta - b.delta)
      .slice(0, 2)
      .map((c) => `${c.habitLabel} (${c.delta.toFixed(1)})`)
      .join(' and ');
    return `On ${latest.date}, recovery is ${Math.round(latest.vitals.recovery)}/100 with ${latest.vitals.sleepDebtHours.toFixed(1)} h sleep debt (HRV est. ${Math.round(latest.vitals.hrvEst)} ms). ${
      topNeg ? `Main drains: ${topNeg}.` : 'Recent sleep and hydration are supporting steady recovery.'
    }`;
  }

  if (/\b(heart|cardio|hrv|rhr|pulse)\b/.test(q)) {
    const cv = latest.systems.cardiovascular;
    return `Cardiovascular is ${Math.round(cv.score)}/100 (${cv.band}), with resting HR est. ${Math.round(latest.vitals.restingHrEst)} bpm and HRV est. ${Math.round(latest.vitals.hrvEst)} ms. ${cv.reason}`;
  }

  if (/\b(posture|back|neck|muscle|weight|outside|appearance|future)\b/.test(q)) {
    return `External proxies on ${latest.date}: posture ${Math.round(latest.external.postureScore)}/100, muscle fullness ${Math.round(latest.external.muscleFullness)}/100, freshness ${Math.round(latest.external.freshnessProxy)}/100, mass trend ${latest.external.weightTrendKg >= 0 ? '+' : ''}${latest.external.weightTrendKg.toFixed(2)} kg.`;
  }

  if (recentDays.length < 2) {
    return 'Not enough data across multiple days yet to compare trends; log a few more days or load the 30-day demo.';
  }

  const avgRec =
    recentDays.reduce((s, d) => s + d.vitals.recovery, 0) / Math.max(1, recentDays.length);
  const lowestSys = Object.values(latest.systems).sort((a, b) => a.score - b.score)[0];
  return `Across your last ${recentDays.length} day(s), average recovery is ${Math.round(avgRec)}/100; on ${latest.date} it sits at ${Math.round(latest.vitals.recovery)}/100 (HRV est. ${Math.round(latest.vitals.hrvEst)} ms, sleep debt ${latest.vitals.sleepDebtHours.toFixed(1)} h). ${
    lowestSys ? `Most strained system: ${lowestSys.name} at ${Math.round(lowestSys.score)}/100 — ${lowestSys.whatChangesIt}` : ''
  }`;
}

export function buildTemplateWeeklyNarrative(snapshots: TwinDaySnapshot[]): string {
  const week = snapshots.filter((s) => !s.isProjected).slice(-7);
  if (week.length === 0) {
    return 'No logged days available for a weekly narrative yet.';
  }
  const first = week[0]!;
  const last = week[week.length - 1]!;
  const avgSleep =
    week.reduce((s, d) => s + d.log.sleep.durationHours, 0) / week.length;
  const avgRec = week.reduce((s, d) => s + d.vitals.recovery, 0) / week.length;
  const deltaRec = last.vitals.recovery - first.vitals.recovery;

  return `Over the last ${week.length} logged day(s) (${first.date} to ${last.date}), sleep averaged ${avgSleep.toFixed(1)} h/night and model recovery averaged ${Math.round(avgRec)}/100 (${deltaRec >= 0 ? '+' : ''}${deltaRec.toFixed(1)} pts from start to end of week). Ending sleep debt is ${last.vitals.sleepDebtHours.toFixed(1)} h with cardiovascular at ${Math.round(last.systems.cardiovascular.score)}/100 and nervous system at ${Math.round(last.systems.nervous.score)}/100.`;
}

export async function askTwin(
  question: string,
  ctx: TwinAskContext,
  status: AiStatus,
  onToken?: (partial: string) => void,
  signal?: AbortSignal,
): Promise<{ text: string; providerUsed: AiAdapterKind }> {
  const guard = evaluateCopilotGuardrails(question, { hasHistory: false });
  if (!guard.allowed && guard.refusalMessage) {
    onToken?.(guard.refusalMessage);
    return { text: guard.refusalMessage, providerUsed: 'none' };
  }

  if (status.activeAdapter !== 'none') {
    try {
      const compact = buildCompactContext(ctx);
      const sysPrompt = `${STRICT_COPILOT_ROLE}\n\nAnswer strictly using the provided engine context. Keep it clear and concise (under 110 words).\n\nEngine Context:\n${compact}`;
      const res = await runActiveModelChat({
        status,
        systemPrompt: sysPrompt,
        messages: [{ role: 'user', content: question }],
        onToken,
        signal,
      });
      if (res.text) {
        onToken?.(res.text);
        return { text: res.text, providerUsed: res.providerUsed };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      if (status.activeAdapter === 'gemini') {
        const msg = err instanceof Error ? `Gemini API error: ${err.message}` : 'Gemini API request failed.';
        onToken?.(msg);
        return { text: msg, providerUsed: 'gemini' };
      }
    }
  }

  const fallback = answerTwinWithTemplate(question, ctx);
  onToken?.(fallback);
  return { text: fallback, providerUsed: 'none' };
}

export async function parseFreeTextWithAi(
  text: string,
  dateIso: string,
  status: AiStatus,
  baseDraft?: DailyLog,
): Promise<ParsedFreeTextResult & { providerUsed: AiAdapterKind }> {
  const guard = evaluateCopilotGuardrails(text, { hasHistory: true, isCheckinMode: true });
  if (!guard.allowed) {
    return {
      blockedBySafety: true,
      safetyMessage: guard.refusalMessage ?? 'Input blocked by guardrails.',
      draft: null,
      extractedNotes: [],
      providerUsed: 'none',
    };
  }

  const base = parseFreeTextToDraft(text, dateIso);
  if (base.blockedBySafety || !base.draft) {
    return { ...base, providerUsed: 'none' };
  }

  const seedDraft = baseDraft ? mergeParsedOntoBaseline(baseDraft, base.draft, text) : base.draft;

  if (status.activeAdapter !== 'none') {
    try {
      const sysPrompt = `${STRICT_COPILOT_ROLE}\n\nTASK: Extract a JSON DailyLog matching the exact structure and field types of Base template JSON. Keep numbers realistic and conservative. Update only fields implied by the user note and keep unmentioned fields close to Base template JSON. Return JSON only.`;
      const res = await runActiveModelChat({
        status,
        systemPrompt: sysPrompt,
        messages: [
          {
            role: 'user',
            content: `Date: ${dateIso}\nUser check-in note: ${text}\nBase template JSON: ${JSON.stringify(seedDraft)}`,
          },
        ],
        jsonMode: true,
      });
      const parsed = DailyLogSchema.safeParse(extractJsonObject(res.text) as DailyLog);
      if (parsed.success) {
        return {
          blockedBySafety: false,
          safetyMessage: null,
          draft: parsed.data,
          extractedNotes: [
            ...base.extractedNotes,
            `Refined by ${res.providerUsed === 'gemini' ? 'Gemini' : 'Ollama'} (${res.modelUsed})`,
          ],
          providerUsed: res.providerUsed,
        };
      }
    } catch {
      // Fall back cleanly to deterministic template parse
    }
  }

  return { ...base, draft: seedDraft, providerUsed: 'none' };
}

function mergeParsedOntoBaseline(existing: DailyLog, fresh: DailyLog, text: string): DailyLog {
  const lower = text.toLowerCase();
  const merged = structuredClone(existing);
  merged.date = fresh.date;

  if (/\b(sleep|slept|insomnia|all[-\s]?nighter|tired|exhausted|rested|groggy|night)\b/.test(lower)) {
    merged.sleep = fresh.sleep;
  }
  if (/\b(step|walk|run|ran|lift|gym|strength|cardio|yoga|mobility|swim|cycl|bike|sit|desk|workout|rest)\b/.test(lower)) {
    merged.movement = fresh.movement;
  }
  if (/\b(coffee|espresso|caffeine|matcha|tea|water|hydrat|dehydrat|beer|wine|drink|cocktail|pizza|salad|burger|food|meal|dinner|takeout|chicken|salmon|oats)\b/.test(lower)) {
    merged.nutrition = fresh.nutrition;
  }
  if (/\b(stress|overwhelmed|anxious|burnout|calm|relaxed|chill|screen|mood|focus)\b/.test(lower)) {
    merged.mind = fresh.mind;
  }
  return DailyLogSchema.parse(merged);
}

export function simulateDraftImpact(
  draft: DailyLog,
  logs: DailyLog[],
  baselineTimeline: TwinDaySnapshot[],
): DraftImpactSummary {
  const baseHistory = logs.filter((l) => l.date < draft.date);
  const merged = [...baseHistory, draft];
  const simulated = simulateTwinTimeline(merged);
  const simSnap = simulated[simulated.length - 1]!;
  const baseline = baselineTimeline[Math.max(0, logs.length - 1)] ?? simSnap;

  const recoveryDelta = simSnap.vitals.recovery - baseline.vitals.recovery;
  const hrvDelta = simSnap.vitals.hrvEst - baseline.vitals.hrvEst;
  const sleepDebtDelta = simSnap.vitals.sleepDebtHours - baseline.vitals.sleepDebtHours;

  const topSystemShifts = (Object.keys(simSnap.systems) as SystemId[])
    .map((id) => ({
      systemId: id,
      name: simSnap.systems[id].name,
      score: simSnap.systems[id].score,
      delta: simSnap.systems[id].score - baseline.systems[id].score,
    }))
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
    .slice(0, 3);

  return {
    draft,
    summaryItems: summarizeDailyLogDraft(draft),
    simulatedSnapshot: simSnap,
    recoveryDelta,
    hrvDelta,
    sleepDebtDelta,
    topSystemShifts,
  };
}

function looksLikeLogInput(message: string): boolean {
  const lower = message.toLowerCase();
  if (
    /\b(log|check[\s-]?in|slept|sleep\s+\d|steps?|coffee|espresso|caffeine|water|liters?|gym|lifted|ran|yoga|walked|sat|desk|stressed|tired|exhausted|burnout|rough night|feel|feeling|today i|dehydrated)\b/.test(
      lower,
    ) &&
    !/\b(why|what is|explain|how does|how did|summarize|summary|compare|recommend)\b/.test(lower)
  ) {
    return true;
  }
  return false;
}

export async function explainDraftImpactWithAi(
  impact: DraftImpactSummary,
  status: AiStatus,
  onToken?: (partial: string) => void,
  signal?: AbortSignal,
): Promise<{ text: string; providerUsed: AiAdapterKind }> {
  const { simulatedSnapshot: snap, recoveryDelta, hrvDelta, sleepDebtDelta, topSystemShifts } = impact;
  const shiftLine = topSystemShifts
    .map((s) => `${s.name} ${Math.round(s.score)}/100 (${s.delta >= 0 ? '+' : ''}${s.delta.toFixed(1)})`)
    .join(', ');

  if (status.activeAdapter !== 'none') {
    try {
      const prompt = [
        `Draft habits: ${impact.summaryItems.join(' | ')}`,
        `Simulated twin for ${snap.date}: Recovery ${Math.round(snap.vitals.recovery)}/100 (${recoveryDelta >= 0 ? '+' : ''}${recoveryDelta.toFixed(1)}), HRV est ${Math.round(snap.vitals.hrvEst)}ms (${hrvDelta >= 0 ? '+' : ''}${hrvDelta.toFixed(1)}), Sleep debt ${snap.vitals.sleepDebtHours.toFixed(1)}h (${sleepDebtDelta >= 0 ? '+' : ''}${sleepDebtDelta.toFixed(1)}h).`,
        `Biggest system shifts: ${shiftLine}.`,
        `Top causal drivers: ${snap.contributions.slice(0, 4).map((c) => `${c.habitLabel} -> ${c.systemId} (${c.delta >= 0 ? '+' : ''}${c.delta.toFixed(1)})`).join('; ')}`,
        `Explain in plain detail what this day does to the user's twin and name one practical adjustment for better recovery tomorrow. Keep under 105 words.`,
      ].join('\n');

      const res = await runActiveModelChat({
        status,
        systemPrompt: STRICT_COPILOT_ROLE,
        messages: [{ role: 'user', content: prompt }],
        onToken,
        signal,
      });
      if (res.text) {
        onToken?.(res.text);
        return { text: res.text, providerUsed: res.providerUsed };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
    }
  }

  const directionWord = recoveryDelta >= 0.4 ? 'lifts' : recoveryDelta <= -0.4 ? 'dips' : 'holds steady';
  const topDriver = snap.contributions.slice().sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))[0];
  const fallback = `With these inputs, Recovery ${directionWord} to ${Math.round(snap.vitals.recovery)}/100 (${recoveryDelta >= 0 ? '+' : ''}${recoveryDelta.toFixed(1)} pts), HRV est. sits at ${Math.round(snap.vitals.hrvEst)} ms, and sleep debt is ${snap.vitals.sleepDebtHours.toFixed(1)} h. Top system shifts: ${shiftLine}.${
    topDriver ? ` Biggest driver: ${topDriver.habitLabel} (${topDriver.delta >= 0 ? '+' : ''}${topDriver.delta.toFixed(1)} on ${topDriver.systemId}).` : ''
  }`;
  onToken?.(fallback);
  return { text: fallback, providerUsed: 'none' };
}

export async function chatWithTwinCopilot(params: {
  message: string;
  history: ChatTurn[];
  ctx: TwinCopilotContext;
  status: AiStatus;
  mode: 'chat' | 'checkin';
  activeDraft?: DailyLog;
  vibeSelection?: VibeCheckInSelection;
  onToken?: (partial: string) => void;
  signal?: AbortSignal;
}): Promise<CopilotReply> {
  const { message, history, ctx, status, mode, activeDraft, vibeSelection, onToken, signal } = params;

  if (message.trim().length > 0) {
    const guard = evaluateCopilotGuardrails(message, {
      hasHistory: history.length > 0,
      isCheckinMode: mode === 'checkin',
    });
    if (!guard.allowed && guard.refusalMessage) {
      onToken?.(guard.refusalMessage);
      return {
        text: guard.refusalMessage,
        providerUsed: 'none',
        modelUsed: null,
        blockedByGuardrail: true,
      };
    }
  } else {
    const safety = checkSafetyRedFlags(message);
    if (safety.flagged && safety.message) {
      onToken?.(safety.message);
      return { text: safety.message, providerUsed: 'none', modelUsed: null, blockedByGuardrail: true };
    }
  }

  const logs = ctx.logs ?? [];
  const targetDate = logs[logs.length - 1]?.date ?? new Date().toISOString().slice(0, 10);
  const shouldExtractLog =
    mode === 'checkin' || Boolean(vibeSelection) || looksLikeLogInput(message);

  let draftImpact: DraftImpactSummary | undefined;

  if (shouldExtractLog) {
    let baseDraft = activeDraft ?? logs[logs.length - 1];
    if (vibeSelection && Object.keys(vibeSelection).length > 0) {
      baseDraft = buildDraftFromVibeChips(vibeSelection, targetDate, baseDraft).draft;
    }

    let finalDraft = baseDraft;
    if (message.trim().length > 0) {
      const parsed = await parseFreeTextWithAi(message, targetDate, status, baseDraft);
      if (parsed.blockedBySafety && parsed.safetyMessage) {
        onToken?.(parsed.safetyMessage);
        return {
          text: parsed.safetyMessage,
          providerUsed: 'none',
          modelUsed: null,
          blockedByGuardrail: true,
        };
      }
      if (parsed.draft) {
        finalDraft = parsed.draft;
      }
    }

    if (finalDraft) {
      draftImpact = simulateDraftImpact(finalDraft, logs, [ctx.latest]);
    }
  }

  const contextBlock = [
    `Engine Context:\n${buildRichContext(ctx)}`,
    draftImpact
      ? `\nSimulated Check-in Draft (${draftImpact.draft.date}):\n${draftImpact.summaryItems.join(', ')}\nSimulated Result: Recovery ${Math.round(draftImpact.simulatedSnapshot.vitals.recovery)}/100 (${draftImpact.recoveryDelta >= 0 ? '+' : ''}${draftImpact.recoveryDelta.toFixed(1)}), HRV ${Math.round(draftImpact.simulatedSnapshot.vitals.hrvEst)}ms (${draftImpact.hrvDelta >= 0 ? '+' : ''}${draftImpact.hrvDelta.toFixed(1)}), Sleep debt ${draftImpact.simulatedSnapshot.vitals.sleepDebtHours.toFixed(1)}h.\nSystem shifts: ${draftImpact.topSystemShifts.map((s) => `${s.name} ${Math.round(s.score)} (${s.delta >= 0 ? '+' : ''}${s.delta.toFixed(1)})`).join(', ')}`
      : '',
  ].join('\n');

  const fullSystemPrompt = [
    STRICT_COPILOT_ROLE,
    'RESPONSE STYLE: Confirm captured check-in habits when present, explain in clear detail how the twin responds (recovery, HRV, sleep debt, and shifted systems), and offer 1 practical adjustment. Keep under 150 words unless asked for deeper breakdown.',
    contextBlock,
  ].join('\n\n');

  if (status.activeAdapter !== 'none') {
    try {
      const chatMessages: ChatTurn[] = [
        ...history.slice(-8),
        {
          role: 'user',
          content:
            message.trim() ||
            (draftImpact
              ? `Please summarize and explain my tapped check-in: ${draftImpact.summaryItems.join(', ')}`
              : 'Explain my twin status.'),
        },
      ];

      const res = await runActiveModelChat({
        status,
        systemPrompt: fullSystemPrompt,
        messages: chatMessages,
        onToken,
        signal,
      });

      if (res.text) {
        onToken?.(res.text);
        return {
          text: res.text,
          providerUsed: res.providerUsed,
          modelUsed: res.modelUsed,
          draftImpact,
          suggestedQuickReplies: draftImpact
            ? ['Add a 20m walk', 'Mark 2 late coffees', 'How do I recover tomorrow?']
            : ['Help me log today quickly', 'Explain my lowest system', 'What should I change tomorrow?'],
        };
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw err;
      }
      if (status.activeAdapter === 'gemini') {
        const msg = err instanceof Error ? `Gemini API error: ${err.message}` : 'Gemini API request failed.';
        onToken?.(msg);
        return {
          text: msg,
          providerUsed: 'gemini',
          modelUsed: status.geminiModel,
          draftImpact,
        };
      }
    }
  }

  let fallbackText: string;
  if (draftImpact) {
    const impactRes = await explainDraftImpactWithAi(draftImpact, {
      ...status,
      activeAdapter: 'none',
    });
    fallbackText = `Captured draft (${draftImpact.summaryItems.slice(0, 4).join(' · ')}). ${impactRes.text} Refine any detail by chatting, or press "Save directly to Twin" below.`;
  } else {
    fallbackText = answerTwinWithTemplate(message, ctx);
  }

  onToken?.(fallbackText);
  return {
    text: fallbackText,
    providerUsed: 'none',
    modelUsed: null,
    draftImpact,
    suggestedQuickReplies: draftImpact
      ? ['Add a 20m walk', 'Mark 2 late coffees', 'How do I recover tomorrow?']
      : ['Explain my Nervous system', 'Summarize my last 7 days', 'Help me log today'],
  };
}

export async function generateWeeklyNarrativeWithAi(
  snapshots: TwinDaySnapshot[],
  status: AiStatus,
  onToken?: (partial: string) => void,
): Promise<{ text: string; providerUsed: AiAdapterKind }> {
  const baseNarrative = buildTemplateWeeklyNarrative(snapshots);
  const week = snapshots.filter((s) => !s.isProjected).slice(-7);
  if (week.length === 0) {
    onToken?.(baseNarrative);
    return { text: baseNarrative, providerUsed: 'none' };
  }

  if (status.activeAdapter !== 'none') {
    try {
      const daysText = week
        .map(
          (d) =>
            `${d.date}: sleep=${d.log.sleep.durationHours}h (Q${d.log.sleep.quality}), steps=${d.log.movement.steps}, act=${d.log.movement.activityType}/${d.log.movement.activeMinutes}m, sit=${d.log.movement.sittingHours}h, stress=${d.log.mind.stress}/10 -> rec=${Math.round(d.vitals.recovery)}, hrv=${Math.round(d.vitals.hrvEst)}, debt=${d.vitals.sleepDebtHours.toFixed(1)}h`,
        )
        .join('\n');

      const res = await runActiveModelChat({
        status,
        systemPrompt: `${STRICT_COPILOT_ROLE}\n\nTASK: Write a clear 3-sentence weekly narrative grounded strictly in the 7-day data. Mention the biggest cause-and-effect pattern and 1 gentle focus for next week.`,
        messages: [
          {
            role: 'user',
            content: `Baseline summary: ${baseNarrative}\n\nDaily breakdown:\n${daysText}`,
          },
        ],
        onToken,
      });
      if (res.text) {
        onToken?.(res.text);
        return { text: res.text, providerUsed: res.providerUsed };
      }
    } catch {
      // Fallback cleanly
    }
  }

  onToken?.(baseNarrative);
  return { text: baseNarrative, providerUsed: 'none' };
}

export async function suggestCounterfactualWithAi(
  goal: string,
  originalDay: DailyLog,
  status: AiStatus,
): Promise<CounterfactualSuggestion> {
  const guard = evaluateCopilotGuardrails(goal, { hasHistory: true });
  if (!guard.allowed && guard.refusalMessage) {
    return {
      sleepHours: originalDay.sleep.durationHours,
      caffeineHour: originalDay.nutrition.lastCaffeineHour,
      sittingHours: originalDay.movement.sittingHours,
      activeMinutes: originalDay.movement.activeMinutes,
      activityType: originalDay.movement.activityType,
      waterLiters: originalDay.nutrition.waterLiters,
      stress: originalDay.mind.stress,
      explanation: guard.refusalMessage,
      providerUsed: 'none',
    };
  }

  const lower = goal.toLowerCase();
  const isMinimalEffort = /\b(lazy|easy|minimal|realistic|busy|desk|tired|low effort)\b/.test(lower);
  const fallback: CounterfactualSuggestion = isMinimalEffort
    ? {
        sleepHours: Number(Math.min(8.5, Math.max(7.6, originalDay.sleep.durationHours + 1.2)).toFixed(1)),
        caffeineHour: Math.min(13.0, originalDay.nutrition.lastCaffeineHour),
        sittingHours: Number(Math.max(5.5, originalDay.movement.sittingHours - 2.0).toFixed(1)),
        activeMinutes: Math.max(25, originalDay.movement.activeMinutes),
        activityType: 'mobility',
        waterLiters: Number(Math.max(2.4, originalDay.nutrition.waterLiters).toFixed(1)),
        stress: Math.max(3, originalDay.mind.stress - 2),
        explanation:
          'Realistic low-effort reset: add ~1.2h sleep (up to ~7.6-8.5h), cap caffeine by 13:00, trim unbroken sitting by 2h, and swap in 25m mobility + 2.4L water.',
        providerUsed: 'none',
      }
    : {
        sleepHours: 8.3,
        caffeineHour: 11.5,
        sittingHours: 5.5,
        activeMinutes: 40,
        activityType: originalDay.movement.activityType === 'rest' ? 'cardio' : originalDay.movement.activityType,
        waterLiters: 2.8,
        stress: 3,
        explanation:
          'High-leverage recovery scenario: 8.3h sleep clears accumulated debt faster, 11:30 caffeine cutoff protects nocturnal HRV, and 40m movement with 5.5h sitting restores posture and vascular tone.',
        providerUsed: 'none',
      };

  if (status.activeAdapter !== 'none') {
    try {
      const sysPrompt = `${STRICT_COPILOT_ROLE}\n\nTASK: Return JSON with keys: sleepHours (4..10.5), caffeineHour (8..21), sittingHours (2..14), activeMinutes (0..90), activityType ("mobility"|"cardio"|"strength"|"rest"), waterLiters (0.8..4.0), stress (1..10), explanation (string under 65 words). Tailor realistically to the Bodyverse habit goal.`;
      const res = await runActiveModelChat({
        status,
        systemPrompt: sysPrompt,
        messages: [
          {
            role: 'user',
            content: `Goal: ${goal}\nOriginal day (${originalDay.date}): sleep=${originalDay.sleep.durationHours}h, caffeineHour=${originalDay.nutrition.lastCaffeineHour}, sitting=${originalDay.movement.sittingHours}h, active=${originalDay.movement.activeMinutes}m ${originalDay.movement.activityType}, water=${originalDay.nutrition.waterLiters}L, stress=${originalDay.mind.stress}/10`,
          },
        ],
        jsonMode: true,
      });
      const raw = extractJsonObject(res.text) as Partial<CounterfactualSuggestion>;
      const validTypes: ActivityType[] = ['mobility', 'cardio', 'strength', 'rest'];
      return {
        sleepHours: Math.min(10.5, Math.max(4, Number(raw.sleepHours ?? fallback.sleepHours))),
        caffeineHour: Math.min(21, Math.max(8, Number(raw.caffeineHour ?? fallback.caffeineHour))),
        sittingHours: Math.min(14, Math.max(2, Number(raw.sittingHours ?? fallback.sittingHours))),
        activeMinutes: Math.min(90, Math.max(0, Math.round(Number(raw.activeMinutes ?? fallback.activeMinutes)))),
        activityType: validTypes.includes(raw.activityType as ActivityType)
          ? (raw.activityType as ActivityType)
          : fallback.activityType,
        waterLiters: Math.min(4, Math.max(0.8, Number(raw.waterLiters ?? fallback.waterLiters))),
        stress: Math.min(10, Math.max(1, Math.round(Number(raw.stress ?? fallback.stress)))),
        explanation:
          typeof raw.explanation === 'string' && raw.explanation.trim().length > 0
            ? sanitizeModelOutput(raw.explanation)
            : fallback.explanation,
        providerUsed: res.providerUsed,
      };
    } catch {
      // Fall back cleanly
    }
  }

  return fallback;
}

export async function explainCounterfactualWithAi(
  originalDate: string,
  peakDeltaRecovery: number,
  deltas: Record<SystemId, number>,
  status: AiStatus,
  onToken?: (partial: string) => void,
): Promise<{ text: string; providerUsed: AiAdapterKind }> {
  const sorted = (Object.entries(deltas) as [SystemId, number][]).sort(
    (a, b) => Math.abs(b[1]) - Math.abs(a[1]),
  );
  const topLine = sorted
    .slice(0, 3)
    .map(([id, d]) => `${id} (${d >= 0 ? '+' : ''}${d.toFixed(1)})`)
    .join(', ');

  if (status.activeAdapter !== 'none') {
    try {
      const res = await runActiveModelChat({
        status,
        systemPrompt: `${STRICT_COPILOT_ROLE}\n\nTASK: Explain why altering this single day ripples across the next 7-14 days based strictly on the provided deltas. Keep under 90 words.`,
        messages: [
          {
            role: 'user',
            content: `Edited date: ${originalDate}\nPeak recovery delta over 14d: ${peakDeltaRecovery >= 0 ? '+' : ''}${peakDeltaRecovery.toFixed(1)} pts\n+7d system deltas: ${sorted.map(([k, v]) => `${k}:${v >= 0 ? '+' : ''}${v.toFixed(1)}`).join(', ')}`,
          },
        ],
        onToken,
      });
      if (res.text) {
        onToken?.(res.text);
        return { text: res.text, providerUsed: res.providerUsed };
      }
    } catch {
      // Fallback below
    }
  }

  const fallback = `Altering ${originalDate} produces a peak recovery shift of ${peakDeltaRecovery >= 0 ? '+' : ''}${peakDeltaRecovery.toFixed(1)} pts across the 14-day window. By day +7, the largest downstream system shifts are ${topLine} because sleep debt and autonomic load decay over multi-day time constants.`;
  onToken?.(fallback);
  return { text: fallback, providerUsed: 'none' };
}

export async function explainPatternsWithAi(
  patterns: HabitPattern[],
  calibration: CalibrationReport,
  status: AiStatus,
  onToken?: (partial: string) => void,
): Promise<{ text: string; recommendedPresetId: string; providerUsed: AiAdapterKind }> {
  const lead = patterns[0];
  let recommendedPresetId = PRESET_EXPERIMENTS[0]!.id;
  if (lead) {
    if (/sleep/i.test(lead.xLabel)) recommendedPresetId = 'exp-sleep';
    else if (/caffeine/i.test(lead.xLabel)) recommendedPresetId = 'exp-caffeine';
    else if (/sitting|breaks/i.test(lead.xLabel)) recommendedPresetId = 'exp-breaks';
    else if (/water|hydrat/i.test(lead.xLabel)) recommendedPresetId = 'exp-hydration';
  }
  const preset = PRESET_EXPERIMENTS.find((p) => p.id === recommendedPresetId) ?? PRESET_EXPERIMENTS[0]!;

  if (status.activeAdapter !== 'none' && patterns.length > 0) {
    try {
      const patternText = patterns
        .slice(0, 4)
        .map((p) => `${p.xLabel} vs ${p.yLabel}: r=${p.r.toFixed(2)}, 95% CI [${p.ciLow.toFixed(2)}, ${p.ciHigh.toFixed(2)}], n=${p.sampleSize}`)
        .join('\n');
      const res = await runActiveModelChat({
        status,
        systemPrompt: `${STRICT_COPILOT_ROLE}\n\nTASK: Explain the observed correlations honestly (remind that correlation does not prove causation) and explain why the recommended 7-day N-of-1 experiment fits. Keep under 105 words.`,
        messages: [
          {
            role: 'user',
            content: `Observed patterns:\n${patternText}\nCalibration: ${calibration.summary}\nRecommended experiment: ${preset.title}`,
          },
        ],
        onToken,
      });
      if (res.text) {
        onToken?.(res.text);
        return { text: res.text, recommendedPresetId: preset.id, providerUsed: res.providerUsed };
      }
    } catch {
      // Fallback below
    }
  }

  const fallback = lead
    ? `Your strongest observed co-movement is ${lead.xLabel} vs ${lead.yLabel} (r = ${lead.r >= 0 ? '+' : ''}${lead.r.toFixed(2)}, n = ${lead.sampleSize}). Remember correlation flags co-movement rather than proving causation on its own. Recommended 7-day N-of-1 test: "${preset.title}" to isolate real recovery impact.`
    : `Log a few more varied days to surface correlations. Meanwhile, "${preset.title}" is a clean 7-day N-of-1 experiment to start with.`;
  onToken?.(fallback);
  return { text: fallback, recommendedPresetId: preset.id, providerUsed: 'none' };
}
