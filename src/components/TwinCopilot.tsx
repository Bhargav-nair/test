import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CaffeineVibe,
  MealVibe,
  MovementVibe,
  SleepVibe,
  StressVibe,
  VibeCheckInSelection,
} from '../ai/parser';
import {
  chatWithTwinCopilot,
  type ChatTurn,
  type DraftImpactSummary,
  type TwinCopilotContext,
} from '../ai/provider';
import { useSpeechInput } from '../ai/useSpeechInput';
import { evaluateExperiment } from '../engine/experiments';
import { computeHabitPatterns } from '../engine/patterns';
import type { DailyLog } from '../engine/types';
import { useTwinStore } from '../store/useTwinStore';
import { IconCheck, IconClose, IconMic, IconSend, IconSparkle } from './Icons';

interface CopilotMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  providerLabel?: string;
  draftImpact?: DraftImpactSummary;
  quickReplies?: string[];
  saved?: boolean;
}

const SLEEP_OPTIONS: { id: SleepVibe; label: string }[] = [
  { id: 'great', label: 'Great (8.2h)' },
  { id: 'okay', label: 'Okay (7.1h)' },
  { id: 'short', label: 'Short (5.5h)' },
  { id: 'rough', label: 'Rough (4.5h)' },
];

const MOVEMENT_OPTIONS: { id: MovementVibe; label: string }[] = [
  { id: 'strength', label: 'Strength (50m)' },
  { id: 'cardio', label: 'Cardio (40m)' },
  { id: 'mobility', label: 'Walk / Mobility' },
  { id: 'desk', label: 'Desk / Rest' },
];

const MEAL_OPTIONS: { id: MealVibe; label: string }[] = [
  { id: 'whole', label: 'Whole-food' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'heavy', label: 'Heavy / Late' },
];

const CAFFEINE_OPTIONS: { id: CaffeineVibe; label: string }[] = [
  { id: 'none', label: 'No coffee' },
  { id: 'morning', label: 'Morning coffee' },
  { id: 'late', label: 'Late coffee' },
];

const STRESS_OPTIONS: { id: StressVibe; label: string }[] = [
  { id: 'calm', label: 'Calm (2/10)' },
  { id: 'steady', label: 'Steady (5/10)' },
  { id: 'high', label: 'High (8/10)' },
  { id: 'burnout', label: 'Overloaded (9/10)' },
];

export function TwinCopilot() {
  const logs = useTwinStore((s) => s.logs);
  const timeline = useTwinStore((s) => s.timeline);
  const calibration = useTwinStore((s) => s.calibration);
  const experiments = useTwinStore((s) => s.experiments);
  const activeScreen = useTwinStore((s) => s.activeScreen);
  const selectedSystem = useTwinStore((s) => s.selectedSystem);
  const viewMode = useTwinStore((s) => s.viewMode);
  const selectedDayOffset = useTwinStore((s) => s.selectedDayOffset);
  const aiStatus = useTwinStore((s) => s.aiStatus);
  const copilotOpen = useTwinStore((s) => s.copilotOpen);
  const copilotMode = useTwinStore((s) => s.copilotMode);
  const copilotQueuedPrompt = useTwinStore((s) => s.copilotQueuedPrompt);
  const openCopilot = useTwinStore((s) => s.openCopilot);
  const closeCopilot = useTwinStore((s) => s.closeCopilot);
  const clearCopilotQueuedPrompt = useTwinStore((s) => s.clearCopilotQueuedPrompt);
  const upsertLog = useTwinStore((s) => s.upsertLog);
  const setPendingDraftForToday = useTwinStore((s) => s.setPendingDraftForToday);
  const setScreen = useTwinStore((s) => s.setScreen);

  const [mode, setMode] = useState<'chat' | 'checkin'>(copilotMode);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<CopilotMessage[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [activeDraft, setActiveDraft] = useState<DailyLog | undefined>(undefined);
  const [vibes, setVibes] = useState<VibeCheckInSelection>({});

  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const speech = useSpeechInput((transcript) => {
    setInput(transcript);
  });

  useEffect(() => {
    setMode(copilotMode);
  }, [copilotMode]);

  const latestIndex = Math.max(0, logs.length - 1);
  const activeIndex = Math.min(
    Math.max(0, latestIndex + selectedDayOffset),
    Math.max(0, timeline.length - 1),
  );
  const activeSnapshot = timeline[activeIndex] ?? timeline[latestIndex];

  const patterns = useMemo(
    () => computeHabitPatterns(logs, timeline.slice(0, logs.length)),
    [logs, timeline],
  );
  const experimentEvals = useMemo(
    () => experiments.map((exp) => evaluateExperiment(exp, logs, timeline)),
    [experiments, logs, timeline],
  );

  const copilotContext = useMemo<TwinCopilotContext | null>(() => {
    if (!activeSnapshot) return null;
    const recentStart = Math.max(0, activeIndex - 6);
    return {
      latest: activeSnapshot,
      recentDays: timeline.slice(recentStart, activeIndex + 1),
      activeScreen,
      selectedSystem,
      viewMode,
      patterns,
      calibration,
      experiments: experimentEvals,
      logs,
    };
  }, [
    activeSnapshot,
    activeIndex,
    timeline,
    activeScreen,
    selectedSystem,
    viewMode,
    patterns,
    calibration,
    experimentEvals,
    logs,
  ]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, streaming, copilotOpen]);

  const sendMessage = useCallback(
    async (
      rawText: string,
      opts?: { vibeOverride?: VibeCheckInSelection; forceMode?: 'chat' | 'checkin' },
    ) => {
      if (!copilotContext || streaming) return;
      const trimmed = rawText.trim();
      const vibeSel = opts?.vibeOverride;
      if (!trimmed && (!vibeSel || Object.keys(vibeSel).length === 0)) return;

      if (speech.listening) speech.stopListening();

      const userSummary =
        trimmed ||
        `Quick check-in: ${Object.entries(vibeSel ?? {})
          .map(([k, v]) => `${k}=${v}`)
          .join(', ')}`;

      const userMsgId = `u-${Date.now()}`;
      const assistantMsgId = `a-${Date.now() + 1}`;
      const historyTurns: ChatTurn[] = messages.map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setMessages((prev) => [
        ...prev,
        { id: userMsgId, role: 'user', content: userSummary },
        {
          id: assistantMsgId,
          role: 'assistant',
          content: aiStatus.activeAdapter === 'gemini' ? 'Thinking with Gemini...' : 'Thinking...',
        },
      ]);
      if (trimmed) setInput('');
      setStreaming(true);
      setMode('chat');

      const controller = new AbortController();
      abortRef.current = controller;

      try {
        const reply = await chatWithTwinCopilot({
          message: trimmed,
          history: historyTurns,
          ctx: copilotContext,
          status: aiStatus,
          mode: opts?.forceMode ?? mode,
          activeDraft,
          vibeSelection: vibeSel,
          signal: controller.signal,
          onToken: (partial) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, content: partial } : m)),
            );
          },
        });

        if (reply.draftImpact) {
          setActiveDraft(reply.draftImpact.draft);
        }

        const providerLabel =
          reply.blockedByGuardrail
            ? 'Guardrail · Bodyverse Topic Lock'
            : reply.providerUsed === 'gemini' && reply.modelUsed
              ? `Gemini API · ${reply.modelUsed}`
              : reply.providerUsed === 'ollama' && reply.modelUsed
                ? `Ollama · ${reply.modelUsed}`
                : 'Template fallback';

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? {
                  ...m,
                  content: reply.text,
                  providerLabel,
                  draftImpact: reply.draftImpact,
                  quickReplies: reply.suggestedQuickReplies,
                }
              : m,
          ),
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    content:
                      m.content === 'Thinking with Gemini...' || m.content === 'Thinking...'
                        ? 'Stopped.'
                        : m.content,
                  }
                : m,
            ),
          );
        }
      } finally {
        abortRef.current = null;
        setStreaming(false);
      }
    },
    [copilotContext, streaming, speech, messages, aiStatus, mode, activeDraft],
  );

  // Trigger queued prompts dispatched from other screens (e.g. "Ask AI about Cardiovascular")
  useEffect(() => {
    if (copilotOpen && copilotQueuedPrompt && copilotContext && !streaming) {
      const prompt = copilotQueuedPrompt;
      clearCopilotQueuedPrompt();
      void sendMessage(prompt, { forceMode: 'chat' });
    }
  }, [copilotOpen, copilotQueuedPrompt, copilotContext, streaming, clearCopilotQueuedPrompt, sendMessage]);

  const handleSaveDraftFromChat = async (msgId: string, draft: DailyLog) => {
    await upsertLog(draft);
    setMessages((prev) =>
      prev.map((m) => (m.id === msgId ? { ...m, saved: true } : m)),
    );
  };

  const handleApplyToToday = (draft: DailyLog) => {
    setPendingDraftForToday(draft);
    setScreen('today');
    closeCopilot();
  };

  const handleSubmitVibes = () => {
    if (Object.keys(vibes).length === 0) return;
    const selected = { ...vibes };
    setVibes({});
    void sendMessage('', { vibeOverride: selected, forceMode: 'checkin' });
  };

  const contextualPrompts = useMemo(() => {
    const sysName = activeSnapshot?.systems[selectedSystem]?.name ?? 'Cardiovascular';
    return [
      `Explain my ${sysName} score in detail`,
      `I'm tired today — help me log with minimal effort`,
      `Why did recovery change recently?`,
      `What single habit helps my twin most tomorrow?`,
    ];
  }, [activeSnapshot, selectedSystem]);

  const vibeCount = Object.keys(vibes).length;

  return (
    <>
      {!copilotOpen ? (
        <button
          type="button"
          className="copilot-fab"
          aria-label="Open Twin AI Copilot"
          onClick={() => openCopilot({ mode: 'chat' })}
        >
          <span
            className={`copilot-status-dot ${aiStatus.activeAdapter !== 'none' ? 'is-online' : ''}`}
            aria-hidden="true"
          />
          <IconSparkle size={16} />
          <span>Twin AI</span>
        </button>
      ) : null}

      {copilotOpen ? (
        <div
          className="copilot-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Bodyverse Twin AI Copilot"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeCopilot();
          }}
        >
          <aside className="copilot-drawer">
            {/* Header */}
            <div className="copilot-header">
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                  <IconSparkle size={17} />
                  <h2 style={{ fontSize: '1.05rem', fontWeight: 700 }}>Twin AI Copilot</h2>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <span className="estimate-tag" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
                    <span
                      className={`copilot-status-dot ${aiStatus.activeAdapter !== 'none' ? 'is-online' : ''}`}
                      aria-hidden="true"
                    />
                    {aiStatus.activeAdapter === 'gemini'
                      ? `Gemini API (${aiStatus.geminiModel})`
                      : aiStatus.activeAdapter === 'ollama'
                        ? `Ollama (${aiStatus.ollamaModel})`
                        : 'Template Fallback'}
                  </span>
                  <span className="estimate-tag">Bodyverse-only · Guarded</span>
                  <button
                    type="button"
                    className="copilot-link-btn"
                    onClick={() => {
                      setScreen('settings');
                      closeCopilot();
                    }}
                  >
                    AI Settings
                  </button>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                {messages.length > 0 ? (
                  <button
                    type="button"
                    className="icon-btn"
                    style={{ minHeight: '32px', padding: '0 0.55rem', fontSize: '0.78rem' }}
                    onClick={() => {
                      setMessages([]);
                      setActiveDraft(undefined);
                    }}
                  >
                    Clear
                  </button>
                ) : null}
                <button
                  type="button"
                  className="icon-btn"
                  style={{ minWidth: '34px', minHeight: '34px', padding: 0 }}
                  aria-label="Close Twin AI Copilot"
                  onClick={closeCopilot}
                >
                  <IconClose size={16} />
                </button>
              </div>
            </div>

            {/* Mode Switcher */}
            <div className="copilot-mode-bar">
              <div className="segmented-toggle" role="tablist" aria-label="Copilot mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'chat'}
                  aria-pressed={mode === 'chat'}
                  className="seg-btn"
                  onClick={() => setMode('chat')}
                >
                  Explain &amp; Chat
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'checkin'}
                  aria-pressed={mode === 'checkin'}
                  className="seg-btn"
                  onClick={() => setMode('checkin')}
                >
                  Quick Tap Check-in
                </button>
              </div>
              {activeSnapshot ? (
                <span className="numeral" style={{ fontSize: '0.75rem', color: 'var(--ink-subtle)' }}>
                  {activeSnapshot.date} &middot; Rec {Math.round(activeSnapshot.vitals.recovery)}
                </span>
              ) : null}
            </div>

            {/* Body */}
            {!copilotContext ? (
              <div style={{ padding: '1.25rem', color: 'var(--ink-muted)', fontSize: '0.9rem' }}>
                No twin snapshots loaded yet. Load the 30-day demo or log a day first.
              </div>
            ) : mode === 'checkin' ? (
              <div className="copilot-scroll" style={{ gap: '0.9rem' }}>
                <div
                  style={{
                    padding: '0.75rem',
                    borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-paper)',
                    border: '1px solid var(--border-hairline)',
                    fontSize: '0.84rem',
                    color: 'var(--ink-muted)',
                  }}
                >
                  <strong>Not in the mood to type or adjust sliders?</strong> Tap whichever vibes
                  fit today (skip any you want) or use the mic below — AI will fill your log and
                  explain how your twin responds.
                </div>

                <div className="vibe-group">
                  <div className="vibe-label">Sleep last night</div>
                  <div className="vibe-chips">
                    {SLEEP_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`vibe-chip ${vibes.sleep === opt.id ? 'is-selected' : ''}`}
                        onClick={() =>
                          setVibes((v) => ({ ...v, sleep: v.sleep === opt.id ? undefined : opt.id }))
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="vibe-group">
                  <div className="vibe-label">Movement / sitting</div>
                  <div className="vibe-chips">
                    {MOVEMENT_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`vibe-chip ${vibes.movement === opt.id ? 'is-selected' : ''}`}
                        onClick={() =>
                          setVibes((v) => ({
                            ...v,
                            movement: v.movement === opt.id ? undefined : opt.id,
                          }))
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="vibe-group">
                  <div className="vibe-label">Meals &amp; caffeine</div>
                  <div className="vibe-chips">
                    {MEAL_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`vibe-chip ${vibes.meal === opt.id ? 'is-selected' : ''}`}
                        onClick={() =>
                          setVibes((v) => ({ ...v, meal: v.meal === opt.id ? undefined : opt.id }))
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                    {CAFFEINE_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`vibe-chip ${vibes.caffeine === opt.id ? 'is-selected' : ''}`}
                        onClick={() =>
                          setVibes((v) => ({
                            ...v,
                            caffeine: v.caffeine === opt.id ? undefined : opt.id,
                          }))
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="vibe-group">
                  <div className="vibe-label">Mental load / stress</div>
                  <div className="vibe-chips">
                    {STRESS_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        className={`vibe-chip ${vibes.stress === opt.id ? 'is-selected' : ''}`}
                        onClick={() =>
                          setVibes((v) => ({ ...v, stress: v.stress === opt.id ? undefined : opt.id }))
                        }
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  className="btn-primary"
                  disabled={vibeCount === 0 || streaming}
                  onClick={handleSubmitVibes}
                >
                  <IconSparkle size={16} />
                  {vibeCount === 0
                    ? 'Tap at least 1 vibe above'
                    : `Analyze ${vibeCount} vibe${vibeCount === 1 ? '' : 's'} & build draft`}
                </button>
              </div>
            ) : (
              <div ref={scrollRef} className="copilot-scroll">
                {messages.length === 0 ? (
                  <div className="copilot-empty">
                    <p style={{ fontSize: '0.88rem', color: 'var(--ink-muted)' }}>
                      Ask me to explain any system, vital, or trend — or just tell me casually how
                      you feel (type or tap the mic) and I&apos;ll turn it into a daily log and
                      explain what changes.
                    </p>
                    <div className="copilot-prompts">
                      {contextualPrompts.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className="vibe-chip"
                          onClick={() => void sendMessage(p)}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`copilot-msg ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}
                    >
                      <div className="copilot-bubble">
                        <div style={{ whiteSpace: 'pre-wrap' }}>{msg.content}</div>
                        {msg.providerLabel ? (
                          <div className="copilot-provider-tag">{msg.providerLabel}</div>
                        ) : null}
                      </div>

                      {msg.draftImpact ? (
                        <div className="copilot-draft-card">
                          <div className="copilot-draft-head">
                            <strong>Draft for {msg.draftImpact.draft.date}</strong>
                            <span
                              className={`numeral ${
                                msg.draftImpact.recoveryDelta >= 0 ? 'delta-pos' : 'delta-neg'
                              }`}
                            >
                              Rec {Math.round(msg.draftImpact.simulatedSnapshot.vitals.recovery)} (
                              {msg.draftImpact.recoveryDelta >= 0 ? '+' : ''}
                              {msg.draftImpact.recoveryDelta.toFixed(1)})
                            </span>
                          </div>
                          <div className="copilot-draft-pills">
                            {msg.draftImpact.summaryItems.map((item) => (
                              <span key={item} className="estimate-tag">
                                {item}
                              </span>
                            ))}
                          </div>
                          <div className="copilot-draft-actions">
                            <button
                              type="button"
                              className="btn-primary"
                              style={{ minHeight: '34px', fontSize: '0.8rem', padding: '0 0.75rem' }}
                              disabled={msg.saved}
                              onClick={() => void handleSaveDraftFromChat(msg.id, msg.draftImpact!.draft)}
                            >
                              <IconCheck size={14} />
                              {msg.saved ? 'Saved to Twin' : 'Save directly to Twin'}
                            </button>
                            <button
                              type="button"
                              className="icon-btn"
                              style={{ minHeight: '34px', fontSize: '0.8rem', padding: '0 0.75rem' }}
                              onClick={() => handleApplyToToday(msg.draftImpact!.draft)}
                            >
                              Tweak in Today form
                            </button>
                          </div>
                        </div>
                      ) : null}

                      {msg.quickReplies && msg.quickReplies.length > 0 && msg.id === messages[messages.length - 1]?.id ? (
                        <div className="vibe-chips" style={{ marginTop: '0.25rem' }}>
                          {msg.quickReplies.map((qr) => (
                            <button
                              key={qr}
                              type="button"
                              className="vibe-chip"
                              disabled={streaming}
                              onClick={() => void sendMessage(qr)}
                            >
                              {qr}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
            )}

            {/* Composer */}
            <form
              className="copilot-composer"
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(input);
              }}
            >
              {speech.speechError ? (
                <div className="copilot-speech-note">{speech.speechError}</div>
              ) : null}
              <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
                <button
                  type="button"
                  className={`icon-btn ${speech.listening ? 'is-recording' : ''}`}
                  style={{ minWidth: '40px', minHeight: '40px', padding: 0, flexShrink: 0 }}
                  aria-label={speech.listening ? 'Stop voice input' : 'Speak input'}
                  title={speech.supported ? 'Voice input (local speech)' : 'Voice input unsupported in this browser'}
                  onClick={speech.toggleListening}
                >
                  <IconMic size={16} />
                </button>
                <input
                  type="text"
                  className="field-input"
                  placeholder={
                    speech.listening
                      ? 'Listening... speak naturally'
                      : mode === 'checkin'
                        ? 'Or add a quick note / speak...'
                        : 'Ask to explain anything, or say how today went...'
                  }
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                />
                {streaming ? (
                  <button
                    type="button"
                    className="btn-danger"
                    style={{ minHeight: '40px', padding: '0 0.75rem', fontSize: '0.82rem', flexShrink: 0 }}
                    onClick={() => abortRef.current?.abort()}
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="submit"
                    className="btn-primary"
                    style={{ minWidth: '42px', minHeight: '40px', padding: '0 0.8rem', flexShrink: 0 }}
                    disabled={!input.trim() || !copilotContext}
                    aria-label="Send message"
                  >
                    <IconSend size={16} />
                  </button>
                )}
              </div>
            </form>
          </aside>
        </div>
      ) : null}
    </>
  );
}
