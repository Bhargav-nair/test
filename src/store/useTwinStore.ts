import { create } from 'zustand';
import {
  DEFAULT_GEMINI_MODEL,
  DEFAULT_OLLAMA_BASE_URL,
  detectAiStatus,
  getAiEngineConfig,
  getOllamaConfig,
  saveAiEngineConfig,
  saveOllamaConfig,
  type AiEngineConfig,
  type AiStatus,
  type OllamaConfig,
} from '../ai/provider';
import { fitPersonalCalibration, type CalibrationReport } from '../engine/calibration';
import { buildSeededDemoLogs } from '../engine/demoData';
import { simulateTwinTimeline } from '../engine/engine';
import { PRESET_EXPERIMENTS, type SelfExperiment } from '../engine/experiments';
import type { DailyLog, SystemId, TwinDaySnapshot } from '../engine/types';
import {
  IndexedDbTwinRepository,
  type ThemeMode,
  type TwinRepository,
  type UnitSystem,
  type UserPreferences,
} from '../persistence/repository';

export type ScreenId = 'twin' | 'today' | 'why' | 'whatif' | 'patterns' | 'settings';

interface TwinStoreState {
  initialized: boolean;
  loading: boolean;
  error: string | null;
  activeScreen: ScreenId;
  selectedSystem: SystemId;
  viewMode: 'inside' | 'outside';
  selectedDayOffset: number;
  logs: DailyLog[];
  undoStack: DailyLog[][];
  timeline: TwinDaySnapshot[];
  calibration: CalibrationReport;
  experiments: SelfExperiment[];
  aiStatus: AiStatus;
  aiConfig: AiEngineConfig;
  ollamaConfig: OllamaConfig;
  copilotOpen: boolean;
  copilotMode: 'chat' | 'checkin';
  copilotQueuedPrompt: string | null;
  pendingDraftForToday: DailyLog | null;
  tourActive: boolean;
  tourStep: number;
  preferences: UserPreferences;
  statusAnnouncement: string;

  init: (repo?: TwinRepository) => Promise<void>;
  setScreen: (screen: ScreenId) => void;
  setSelectedSystem: (system: SystemId) => void;
  setViewMode: (mode: 'inside' | 'outside') => void;
  setDayOffset: (offset: number) => void;
  loadSeededDemo: () => Promise<void>;
  upsertLog: (log: DailyLog) => Promise<void>;
  importLogs: (incoming: DailyLog[], mode: 'merge' | 'replace') => Promise<void>;
  undoLastEdit: () => Promise<void>;
  addExperiment: (presetId: string) => void;
  removeExperiment: (id: string) => void;
  startTour: () => void;
  setTourStep: (step: number) => void;
  closeTour: () => void;
  refreshAiStatus: () => Promise<void>;
  setAiConfig: (patch: Partial<AiEngineConfig>) => Promise<void>;
  setOllamaConfig: (patch: Partial<OllamaConfig>) => Promise<void>;
  openCopilot: (opts?: { mode?: 'chat' | 'checkin'; prompt?: string }) => void;
  closeCopilot: () => void;
  clearCopilotQueuedPrompt: () => void;
  setPendingDraftForToday: (draft: DailyLog | null) => void;
  setTheme: (theme: ThemeMode) => Promise<void>;
  setUnits: (units: UnitSystem) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  reopenOnboarding: () => void;
  deleteAllData: () => Promise<void>;
  clearError: () => void;
}

let activeRepo: TwinRepository = new IndexedDbTwinRepository();

function computeTwinBundle(logs: DailyLog[]): {
  timeline: TwinDaySnapshot[];
  calibration: CalibrationReport;
} {
  const calibration = fitPersonalCalibration(logs);
  if (logs.length === 0) {
    return { timeline: [], calibration };
  }
  const timeline = simulateTwinTimeline(logs, {
    projectDays: 90,
    multipliers: calibration.eligible ? calibration : undefined,
  });
  return { timeline, calibration };
}

function getSystemDefaultTheme(): ThemeMode {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches) {
    return 'dark';
  }
  return 'light';
}

function defaultExperimentsFor(logs: DailyLog[]): SelfExperiment[] {
  const startDate = logs[24]?.date ?? logs[0]?.date ?? '2026-12-01';
  return [
    {
      ...PRESET_EXPERIMENTS[0]!,
      startDate,
    },
    {
      ...PRESET_EXPERIMENTS[1]!,
      startDate,
    },
  ];
}

export const useTwinStore = create<TwinStoreState>((set, get) => ({
  initialized: false,
  loading: true,
  error: null,
  activeScreen: 'twin',
  selectedSystem: 'cardiovascular',
  viewMode: 'inside',
  selectedDayOffset: 0,
  logs: [],
  undoStack: [],
  timeline: [],
  calibration: fitPersonalCalibration([]),
  experiments: [],
  aiStatus: {
    activeAdapter: 'none',
    geminiAvailable: false,
    geminiViaProxy: false,
    geminiModel: DEFAULT_GEMINI_MODEL,
    ollamaAvailable: false,
    ollamaModel: null,
    availableModels: [],
    baseUrl: DEFAULT_OLLAMA_BASE_URL,
    errorHint: null,
    webgpuSupported: typeof navigator !== 'undefined' && 'gpu' in navigator,
    checkedAt: '',
  },
  aiConfig: getAiEngineConfig(),
  ollamaConfig: getOllamaConfig(),
  copilotOpen: false,
  copilotMode: 'chat',
  copilotQueuedPrompt: null,
  pendingDraftForToday: null,
  tourActive: false,
  tourStep: 0,
  preferences: {
    theme: getSystemDefaultTheme(),
    units: 'metric',
    onboardingComplete: false,
    demoMode: false,
  },
  statusAnnouncement: '',

  init: async (repo) => {
    if (repo) activeRepo = repo;
    set({ loading: true, error: null });
    try {
      const saved = await activeRepo.loadAll();
      if (saved && saved.logs.length > 0) {
        const { timeline, calibration } = computeTwinBundle(saved.logs);
        set({
          initialized: true,
          loading: false,
          logs: saved.logs,
          timeline,
          calibration,
          experiments: defaultExperimentsFor(saved.logs),
          preferences: {
            ...saved.preferences,
            onboardingComplete:
              get().preferences.onboardingComplete || saved.preferences.onboardingComplete,
          },
          selectedDayOffset: 0,
        });
      } else {
        const seeded = buildSeededDemoLogs();
        const { timeline, calibration } = computeTwinBundle(seeded);
        const prefs: UserPreferences = {
          ...(saved?.preferences ?? {
            theme: getSystemDefaultTheme(),
            units: 'metric',
            onboardingComplete: false,
            demoMode: true,
          }),
          onboardingComplete:
            get().preferences.onboardingComplete || (saved?.preferences?.onboardingComplete ?? false),
        };
        await activeRepo.saveLogs(seeded);
        await activeRepo.savePreferences(prefs);
        set({
          initialized: true,
          loading: false,
          logs: seeded,
          timeline,
          calibration,
          experiments: defaultExperimentsFor(seeded),
          preferences: prefs,
          selectedDayOffset: 0,
          statusAnnouncement: 'Loaded 30-day exam-season demo persona.',
        });
      }
      // Non-blocking AI adapter detection
      void get().refreshAiStatus();
    } catch (err) {
      const fallback = buildSeededDemoLogs();
      const { timeline, calibration } = computeTwinBundle(fallback);
      set({
        initialized: true,
        loading: false,
        error:
          err instanceof Error
            ? `Could not read local storage (${err.message}). Using in-memory session.`
            : 'Could not read local storage. Using in-memory session.',
        logs: fallback,
        timeline,
        calibration,
        experiments: defaultExperimentsFor(fallback),
      });
    }
  },

  setScreen: (screen) => set({ activeScreen: screen }),
  setSelectedSystem: (system) => set({ selectedSystem: system }),
  setViewMode: (mode) => set({ viewMode: mode }),
  setDayOffset: (offset) => set({ selectedDayOffset: offset }),

  loadSeededDemo: async () => {
    const prev = get().logs;
    const seeded = buildSeededDemoLogs();
    const { timeline, calibration } = computeTwinBundle(seeded);
    const prefs = { ...get().preferences, demoMode: true, onboardingComplete: true };
    set((s) => ({
      logs: seeded,
      timeline,
      calibration,
      experiments: defaultExperimentsFor(seeded),
      undoStack: prev.length > 0 ? [...s.undoStack.slice(-9), prev] : s.undoStack,
      selectedDayOffset: 0,
      preferences: prefs,
      statusAnnouncement: '30-day exam-season demo persona loaded.',
    }));
    await activeRepo.saveLogs(seeded);
    await activeRepo.savePreferences(prefs);
  },

  upsertLog: async (log) => {
    const prev = get().logs;
    const exists = prev.some((l) => l.date === log.date);
    const nextLogs = (exists ? prev.map((l) => (l.date === log.date ? log : l)) : [...prev, log]).sort(
      (a, b) => a.date.localeCompare(b.date),
    );
    const { timeline, calibration } = computeTwinBundle(nextLogs);
    const prefs = { ...get().preferences, demoMode: false };
    set((s) => ({
      logs: nextLogs,
      timeline,
      calibration,
      undoStack: [...s.undoStack.slice(-9), prev],
      selectedDayOffset: 0,
      preferences: prefs,
      statusAnnouncement: `Updated ${log.date}; twin systems recalculated.`,
    }));
    await activeRepo.saveLogs(nextLogs);
    await activeRepo.savePreferences(prefs);
  },

  importLogs: async (incoming, mode) => {
    const prev = get().logs;
    let nextLogs: DailyLog[];
    if (mode === 'replace') {
      nextLogs = [...incoming].sort((a, b) => a.date.localeCompare(b.date));
    } else {
      const map = new Map<string, DailyLog>();
      for (const l of prev) map.set(l.date, l);
      for (const l of incoming) map.set(l.date, l);
      nextLogs = Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
    }
    const { timeline, calibration } = computeTwinBundle(nextLogs);
    const prefs = { ...get().preferences, demoMode: false, onboardingComplete: true };
    set((s) => ({
      logs: nextLogs,
      timeline,
      calibration,
      undoStack: [...s.undoStack.slice(-9), prev],
      selectedDayOffset: 0,
      preferences: prefs,
      statusAnnouncement: `Imported ${incoming.length} daily log(s).`,
    }));
    await activeRepo.saveLogs(nextLogs);
    await activeRepo.savePreferences(prefs);
  },

  undoLastEdit: async () => {
    const stack = get().undoStack;
    if (stack.length === 0) return;
    const previous = stack[stack.length - 1]!;
    const { timeline, calibration } = computeTwinBundle(previous);
    set({
      logs: previous,
      timeline,
      calibration,
      undoStack: stack.slice(0, -1),
      selectedDayOffset: 0,
      statusAnnouncement: 'Reverted last log edit.',
    });
    await activeRepo.saveLogs(previous);
  },

  addExperiment: (presetId) => {
    const preset = PRESET_EXPERIMENTS.find((p) => p.id === presetId);
    if (!preset) return;
    const logs = get().logs;
    const startDate = logs[Math.max(0, logs.length - 7)]?.date ?? new Date().toISOString().slice(0, 10);
    const created: SelfExperiment = {
      ...preset,
      id: `${preset.id}-${Date.now()}`,
      startDate,
    };
    set((s) => ({
      experiments: [created, ...s.experiments.filter((e) => e.rule !== preset.rule)],
      statusAnnouncement: `Started experiment: ${preset.title}.`,
    }));
  },

  removeExperiment: (id) => {
    set((s) => ({
      experiments: s.experiments.filter((e) => e.id !== id),
    }));
  },

  startTour: () => {
    set({
      tourActive: true,
      tourStep: 0,
      activeScreen: 'twin',
      viewMode: 'inside',
      selectedDayOffset: 0,
      selectedSystem: 'cardiovascular',
    });
  },

  setTourStep: (step) => set({ tourStep: step }),
  closeTour: () => set({ tourActive: false, tourStep: 0 }),

  refreshAiStatus: async () => {
    const cfg = get().aiConfig;
    const status = await detectAiStatus(cfg);
    set({ aiStatus: status });
  },

  setAiConfig: async (patch) => {
    const nextConfig = saveAiEngineConfig(patch);
    set({
      aiConfig: nextConfig,
      ollamaConfig: { baseUrl: nextConfig.ollamaBaseUrl, preferredModel: nextConfig.ollamaModel },
    });
    const status = await detectAiStatus(nextConfig);
    set({ aiStatus: status });
  },

  setOllamaConfig: async (patch) => {
    const nextOllama = saveOllamaConfig(patch);
    const nextAi = getAiEngineConfig();
    set({ ollamaConfig: nextOllama, aiConfig: nextAi });
    const status = await detectAiStatus(nextAi);
    set({ aiStatus: status });
  },

  openCopilot: (opts) => {
    set((s) => ({
      copilotOpen: true,
      copilotMode: opts?.mode ?? s.copilotMode,
      copilotQueuedPrompt: opts?.prompt ?? null,
    }));
  },

  closeCopilot: () => set({ copilotOpen: false }),
  clearCopilotQueuedPrompt: () => set({ copilotQueuedPrompt: null }),
  setPendingDraftForToday: (draft) => set({ pendingDraftForToday: draft }),

  setTheme: async (theme) => {
    const prefs = { ...get().preferences, theme };
    set({ preferences: prefs });
    await activeRepo.savePreferences(prefs);
  },

  setUnits: async (units) => {
    const prefs = { ...get().preferences, units };
    set({ preferences: prefs });
    await activeRepo.savePreferences(prefs);
  },

  completeOnboarding: async () => {
    const prefs = { ...get().preferences, onboardingComplete: true };
    set({ preferences: prefs });
    await activeRepo.savePreferences(prefs);
  },

  reopenOnboarding: () => {
    set((s) => ({ preferences: { ...s.preferences, onboardingComplete: false } }));
  },

  deleteAllData: async () => {
    const prefs = { ...get().preferences, demoMode: false };
    set({
      logs: [],
      timeline: [],
      calibration: fitPersonalCalibration([]),
      experiments: [],
      undoStack: [],
      selectedDayOffset: 0,
      preferences: prefs,
      statusAnnouncement: 'All local twin data erased.',
    });
    await activeRepo.deleteAll();
    await activeRepo.savePreferences(prefs);
  },

  clearError: () => set({ error: null }),
}));
