import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { buildDraftFromVibeChips, type VibeCheckInSelection } from '../ai/parser';
import {
  explainDraftImpactWithAi,
  parseFreeTextWithAi,
  simulateDraftImpact,
} from '../ai/provider';
import { useSpeechInput } from '../ai/useSpeechInput';
import { IconMic, IconSparkle, IconUndo } from '../components/Icons';
import { simulateTwinTimeline } from '../engine/engine';
import { DailyLogSchema } from '../engine/schema';
import type { ActivityType, DailyLog, MealQualityTag, SystemId } from '../engine/types';
import { useTwinStore } from '../store/useTwinStore';

const PostureCheckPanel = lazy(() =>
  import('../components/PostureCheckPanel').then((m) => ({ default: m.PostureCheckPanel })),
);

const SYSTEM_IDS: SystemId[] = [
  'nervous',
  'cardiovascular',
  'respiratory',
  'digestive',
  'muscular',
  'skeletal',
];

function buildDefaultDraft(latest?: DailyLog): DailyLog {
  if (latest) {
    return structuredClone(latest);
  }
  return {
    date: new Date().toISOString().slice(0, 10),
    sleep: { durationHours: 7.5, bedtime: '23:15', wake: '06:45', quality: 4 },
    movement: { steps: 8200, activeMinutes: 35, activityType: 'cardio', sessionRpe: 6, sittingHours: 6.5 },
    nutrition: {
      meals: [{ time: '19:30', qualityTag: 'balanced', proteinGrams: 95, fiberGrams: 26, alcoholDrinks: 0 }],
      waterLiters: 2.4,
      caffeineCups: 2,
      lastCaffeineHour: 12.0,
    },
    mind: { stress: 4, mood: 4, focusHours: 5.5, screenHours: 6.5, breaksCount: 6 },
  };
}

export function TodayScreen() {
  const logs = useTwinStore((s) => s.logs);
  const timeline = useTwinStore((s) => s.timeline);
  const undoStack = useTwinStore((s) => s.undoStack);
  const upsertLog = useTwinStore((s) => s.upsertLog);
  const undoLastEdit = useTwinStore((s) => s.undoLastEdit);
  const setScreen = useTwinStore((s) => s.setScreen);

  const latestLog = logs[logs.length - 1];
  const aiStatus = useTwinStore((s) => s.aiStatus);
  const openCopilot = useTwinStore((s) => s.openCopilot);
  const pendingDraftForToday = useTwinStore((s) => s.pendingDraftForToday);
  const setPendingDraftForToday = useTwinStore((s) => s.setPendingDraftForToday);
  const [draft, setDraft] = useState<DailyLog>(() => buildDefaultDraft(latestLog));
  const [validationError, setValidationError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [freeText, setFreeText] = useState('');
  const [parseMessage, setParseMessage] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [aiImpactText, setAiImpactText] = useState<string | null>(null);
  const [explainingImpact, setExplainingImpact] = useState(false);

  const speech = useSpeechInput((transcript) => {
    setFreeText(transcript);
  });

  useEffect(() => {
    if (pendingDraftForToday) {
      setDraft(pendingDraftForToday);
      setParseMessage('Loaded draft from Twin AI Copilot for your review.');
      setPendingDraftForToday(null);
    }
  }, [pendingDraftForToday, setPendingDraftForToday]);

  const primaryMeal = draft.nutrition.meals[draft.nutrition.meals.length - 1] ?? {
    time: '19:30',
    qualityTag: 'balanced' as MealQualityTag,
    proteinGrams: 90,
    fiberGrams: 24,
    alcoholDrinks: 0,
  };

  // Live reactive simulation as sliders move
  const livePreview = useMemo(() => {
    const baseHistory = logs.filter((l) => l.date < draft.date);
    const merged = [...baseHistory, draft];
    const simulated = simulateTwinTimeline(merged);
    return simulated[simulated.length - 1];
  }, [logs, draft]);

  const savedBaseline = timeline[Math.max(0, logs.length - 1)];

  const updateMealSummary = (patch: {
    qualityTag?: MealQualityTag;
    time?: string;
    totalProtein?: number;
    totalFiber?: number;
    totalAlcohol?: number;
  }) => {
    const currentTotalProtein = draft.nutrition.meals.reduce((s, m) => s + (m.proteinGrams ?? 30), 0);
    const currentTotalFiber = draft.nutrition.meals.reduce((s, m) => s + m.fiberGrams, 0);
    const nextProtein = patch.totalProtein ?? currentTotalProtein;
    const nextFiber = patch.totalFiber ?? currentTotalFiber;
    const nextAlcohol = patch.totalAlcohol ?? draft.nutrition.meals.reduce((s, m) => s + m.alcoholDrinks, 0);

    setDraft((prev) => ({
      ...prev,
      nutrition: {
        ...prev.nutrition,
        meals: [
          {
            time: patch.time ?? primaryMeal.time,
            qualityTag: patch.qualityTag ?? primaryMeal.qualityTag,
            proteinGrams: nextProtein,
            fiberGrams: nextFiber,
            alcoholDrinks: nextAlcohol,
          },
        ],
      },
    }));
  };

  const handleSave = async () => {
    const parsed = DailyLogSchema.safeParse(draft);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setValidationError(
        `Check "${issue?.path.join('.') || 'log'}": ${issue?.message ?? 'invalid value'}.`,
      );
      return;
    }
    setValidationError(null);
    await upsertLog(parsed.data);
    setSavedBanner(`Saved ${parsed.data.date} and updated your twin.`);
  };

  const handleParseFreeText = async () => {
    if (!freeText.trim()) return;
    if (speech.listening) speech.stopListening();
    setParsing(true);
    setValidationError(null);
    setParseMessage(null);
    try {
      const res = await parseFreeTextWithAi(freeText, draft.date, aiStatus, draft);
      if (res.blockedBySafety && res.safetyMessage) {
        setValidationError(res.safetyMessage);
        return;
      }
      if (res.draft) {
        setDraft(res.draft);
        setAiImpactText(null);
        setParseMessage(
          `Parsed into draft below for your review (${res.extractedNotes.join(' · ') || 'baseline fields'}). Confirm and press "Save daily log" when ready.`,
        );
      }
    } finally {
      setParsing(false);
    }
  };

  const applyQuickVibePreset = async (label: string, selection: VibeCheckInSelection) => {
    const built = buildDraftFromVibeChips(selection, draft.date, draft);
    setDraft(built.draft);
    setValidationError(null);
    setParseMessage(`Applied "${label}" preset (${built.summaryNotes.join(' · ')}).`);
    setExplainingImpact(true);
    setAiImpactText('');
    try {
      const impact = simulateDraftImpact(built.draft, logs, timeline);
      const res = await explainDraftImpactWithAi(impact, aiStatus, (partial) => setAiImpactText(partial));
      setAiImpactText(res.text);
    } finally {
      setExplainingImpact(false);
    }
  };

  const handleExplainImpact = async () => {
    setExplainingImpact(true);
    setAiImpactText('');
    try {
      const impact = simulateDraftImpact(draft, logs, timeline);
      const res = await explainDraftImpactWithAi(impact, aiStatus, (partial) => setAiImpactText(partial));
      setAiImpactText(res.text);
    } finally {
      setExplainingImpact(false);
    }
  };

  const totalProtein = Math.round(draft.nutrition.meals.reduce((s, m) => s + (m.proteinGrams ?? 30), 0));
  const totalFiber = Math.round(draft.nutrition.meals.reduce((s, m) => s + m.fiberGrams, 0));
  const totalAlcohol = draft.nutrition.meals.reduce((s, m) => s + m.alcoholDrinks, 0);

  return (
    <div className="today-grid">
      {/* Left: 20-Second Log Form */}
      <section className="panel-section" aria-label="Daily habit check-in">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
          <div>
            <h1 style={{ fontSize: '1.3rem', fontWeight: 700 }}>20-Second Daily Log</h1>
            <p style={{ fontSize: '0.86rem', color: 'var(--ink-muted)' }}>
              Adjust inputs and watch the twin respond live before saving.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            {undoStack.length > 0 ? (
              <button
                type="button"
                className="icon-btn"
                onClick={() => void undoLastEdit()}
              >
                <IconUndo size={16} />
                Undo edit
              </button>
            ) : null}
            <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.85rem' }}>
              <span>Date</span>
              <input
                type="date"
                className="field-input"
                style={{ width: 'auto', minHeight: '44px' }}
                value={draft.date}
                onChange={(e) => setDraft((p) => ({ ...p, date: e.target.value }))}
              />
            </label>
          </div>
        </div>

        {validationError ? (
          <div
            role="alert"
            style={{
              padding: '0.65rem 0.875rem',
              borderRadius: 'var(--radius-md)',
              background: 'var(--signal-red-soft)',
              color: 'var(--signal-red-ink)',
              fontSize: '0.88rem',
            }}
          >
            {validationError}
          </div>
        ) : null}

        {savedBanner ? (
          <div
            role="status"
            style={{
              padding: '0.65rem 0.875rem',
              borderRadius: 'var(--radius-md)',
              background: 'var(--signal-teal-soft)',
              color: 'var(--signal-teal-ink)',
              fontSize: '0.88rem',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: '0.5rem',
              flexWrap: 'wrap',
            }}
          >
            <span>{savedBanner}</span>
            <button type="button" className="icon-btn" onClick={() => setScreen('twin')}>
              View Twin Plate
            </button>
          </div>
        ) : null}

        {/* Optional Free-Text Log Parser (confirm before saving) */}
        <div
          style={{
            padding: '0.75rem',
            borderRadius: 'var(--radius-md)',
            background: 'var(--bg-paper)',
            border: '1px solid var(--border-hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.45rem',
          }}
        >
          <label className="field-label" style={{ gap: '0.3rem' }}>
            <span className="field-header">
              <span>Optional quick-note entry (parsed to draft for confirmation)</span>
              <span className="estimate-tag">
                {aiStatus.activeAdapter === 'gemini'
                  ? `Gemini (${aiStatus.geminiModel})`
                  : aiStatus.activeAdapter === 'ollama'
                    ? `Ollama (${aiStatus.ollamaModel})`
                    : 'Template parser'}
              </span>
            </span>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`icon-btn ${speech.listening ? 'is-recording' : ''}`}
                style={{ minWidth: '40px', padding: '0 0.65rem' }}
                aria-label={speech.listening ? 'Stop voice dictation' : 'Dictate quick note'}
                title={speech.supported ? 'Speak instead of typing' : 'Voice input unsupported in this browser'}
                onClick={speech.toggleListening}
              >
                <IconMic size={16} />
                <span>{speech.listening ? 'Listening...' : 'Speak'}</span>
              </button>
              <input
                type="text"
                className="field-input"
                style={{ flex: '1 1 220px' }}
                placeholder='e.g. "slept 5.5 hrs, 3 coffees til 6pm, stressed 8/10, 4200 steps"'
                value={freeText}
                onChange={(e) => setFreeText(e.target.value)}
              />
              <button
                type="button"
                className="icon-btn"
                disabled={parsing || !freeText.trim()}
                onClick={() => void handleParseFreeText()}
              >
                {parsing ? 'Parsing...' : 'Parse to draft'}
              </button>
            </div>
          </label>
          {speech.speechError ? (
            <div style={{ fontSize: '0.8rem', color: 'var(--signal-amber-ink)' }}>
              {speech.speechError}
            </div>
          ) : null}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', paddingTop: '0.15rem' }}>
            <span style={{ fontSize: '0.76rem', color: 'var(--ink-subtle)' }}>
              Not in the mood to type?
            </span>
            <button
              type="button"
              className="vibe-chip"
              onClick={() =>
                void applyQuickVibePreset('Rough night + desk', {
                  sleep: 'rough',
                  movement: 'desk',
                  caffeine: 'late',
                  stress: 'high',
                })
              }
            >
              Rough night + desk
            </button>
            <button
              type="button"
              className="vibe-chip"
              onClick={() =>
                void applyQuickVibePreset('Solid sleep + gym', {
                  sleep: 'great',
                  movement: 'strength',
                  meal: 'whole',
                  caffeine: 'morning',
                  stress: 'steady',
                })
              }
            >
              Solid sleep + gym
            </button>
            <button
              type="button"
              className="vibe-chip"
              onClick={() =>
                void applyQuickVibePreset('Calm recovery', {
                  sleep: 'okay',
                  movement: 'mobility',
                  meal: 'balanced',
                  caffeine: 'none',
                  stress: 'calm',
                })
              }
            >
              Calm recovery
            </button>
            <button
              type="button"
              className="vibe-chip"
              onClick={() => openCopilot({ mode: 'checkin' })}
            >
              <IconSparkle size={13} />
              AI Tap Check-in
            </button>
          </div>
          {parseMessage ? (
            <div role="status" style={{ fontSize: '0.82rem', color: 'var(--signal-teal-ink)' }}>
              {parseMessage}
            </div>
          ) : null}
        </div>

        {/* Sleep */}
        <div className="field-grid">
          <label className="field-label">
            <span className="field-header">
              <span>Sleep duration</span>
              <span className="numeral">{draft.sleep.durationHours.toFixed(1)} h</span>
            </span>
            <input
              type="range"
              min={3}
              max={11}
              step={0.1}
              value={draft.sleep.durationHours}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  sleep: { ...p.sleep, durationHours: Number(e.target.value) },
                }))
              }
            />
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Sleep quality (1–5)</span>
              <span className="numeral">{draft.sleep.quality}/5</span>
            </span>
            <input
              type="range"
              min={1}
              max={5}
              step={1}
              value={draft.sleep.quality}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  sleep: { ...p.sleep, quality: Number(e.target.value) as 1 | 2 | 3 | 4 | 5 },
                }))
              }
            />
          </label>
        </div>

        {/* Movement */}
        <div className="field-grid">
          <label className="field-label">
            <span className="field-header">
              <span>Steps</span>
              <span className="numeral">{draft.movement.steps.toLocaleString()}</span>
            </span>
            <input
              type="range"
              min={500}
              max={20000}
              step={250}
              value={draft.movement.steps}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  movement: { ...p.movement, steps: Number(e.target.value) },
                }))
              }
            />
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Activity type</span>
            </span>
            <select
              className="field-select"
              value={draft.movement.activityType}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  movement: { ...p.movement, activityType: e.target.value as ActivityType },
                }))
              }
            >
              <option value="strength">Strength training</option>
              <option value="cardio">Cardio / Aerobic</option>
              <option value="mobility">Mobility / Recovery</option>
              <option value="rest">Rest day</option>
            </select>
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Active minutes &amp; RPE</span>
              <span className="numeral">
                {draft.movement.activeMinutes} m &middot; RPE {draft.movement.sessionRpe}
              </span>
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="range"
                aria-label="Active minutes"
                min={0}
                max={120}
                step={5}
                value={draft.movement.activeMinutes}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    movement: { ...p.movement, activeMinutes: Number(e.target.value) },
                  }))
                }
              />
              <input
                type="range"
                aria-label="Session RPE"
                min={1}
                max={10}
                step={1}
                value={draft.movement.sessionRpe}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    movement: { ...p.movement, sessionRpe: Number(e.target.value) },
                  }))
                }
              />
            </div>
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Sitting hours</span>
              <span className="numeral">{draft.movement.sittingHours.toFixed(1)} h</span>
            </span>
            <input
              type="range"
              min={1}
              max={15}
              step={0.5}
              value={draft.movement.sittingHours}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  movement: { ...p.movement, sittingHours: Number(e.target.value) },
                }))
              }
            />
          </label>
        </div>

        {/* Nutrition & Stimulants */}
        <div className="field-grid">
          <label className="field-label">
            <span className="field-header">
              <span>Water intake</span>
              <span className="numeral">{draft.nutrition.waterLiters.toFixed(1)} L</span>
            </span>
            <input
              type="range"
              min={0.5}
              max={4.5}
              step={0.1}
              value={draft.nutrition.waterLiters}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  nutrition: { ...p.nutrition, waterLiters: Number(e.target.value) },
                }))
              }
            />
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Last caffeine hour</span>
              <span className="numeral">
                {draft.nutrition.caffeineCups === 0
                  ? 'None'
                  : `${Math.floor(draft.nutrition.lastCaffeineHour)}:00 (${draft.nutrition.caffeineCups} ${draft.nutrition.caffeineCups === 1 ? 'cup' : 'cups'})`}
              </span>
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="range"
                aria-label="Caffeine cups"
                min={0}
                max={6}
                step={1}
                value={draft.nutrition.caffeineCups}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    nutrition: { ...p.nutrition, caffeineCups: Number(e.target.value) },
                  }))
                }
              />
              <input
                type="range"
                aria-label="Last caffeine hour"
                min={7}
                max={22}
                step={0.5}
                value={draft.nutrition.lastCaffeineHour}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    nutrition: { ...p.nutrition, lastCaffeineHour: Number(e.target.value) },
                  }))
                }
              />
            </div>
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Meal pattern</span>
            </span>
            <select
              className="field-select"
              value={primaryMeal.qualityTag}
              onChange={(e) => updateMealSummary({ qualityTag: e.target.value as MealQualityTag })}
            >
              <option value="whole">Whole-food &amp; high micronutrient</option>
              <option value="balanced">Balanced mixed meals</option>
              <option value="processed">Processed / convenience</option>
              <option value="heavy">Heavy / late rich meal</option>
            </select>
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Fiber &amp; Protein</span>
              <span className="numeral">
                {totalFiber} g fiber &middot; {totalProtein} g protein
              </span>
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="range"
                aria-label="Daily fiber grams"
                min={5}
                max={50}
                step={1}
                value={totalFiber}
                onChange={(e) => updateMealSummary({ totalFiber: Number(e.target.value) })}
              />
              <input
                type="range"
                aria-label="Daily protein grams"
                min={40}
                max={180}
                step={5}
                value={totalProtein}
                onChange={(e) => updateMealSummary({ totalProtein: Number(e.target.value) })}
              />
            </div>
          </label>
        </div>

        {/* Mind & Recovery Habits */}
        <div className="field-grid">
          <label className="field-label">
            <span className="field-header">
              <span>Perceived stress (1–10)</span>
              <span className="numeral">{draft.mind.stress}/10</span>
            </span>
            <input
              type="range"
              min={1}
              max={10}
              step={1}
              value={draft.mind.stress}
              onChange={(e) =>
                setDraft((p) => ({ ...p, mind: { ...p.mind, stress: Number(e.target.value) } }))
              }
            />
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Screen hours &amp; breaks</span>
              <span className="numeral">
                {draft.mind.screenHours} h &middot; {draft.mind.breaksCount} breaks
              </span>
            </span>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <input
                type="range"
                aria-label="Screen hours"
                min={1}
                max={15}
                step={0.5}
                value={draft.mind.screenHours}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    mind: { ...p.mind, screenHours: Number(e.target.value) },
                  }))
                }
              />
              <input
                type="range"
                aria-label="Movement breaks"
                min={0}
                max={14}
                step={1}
                value={draft.mind.breaksCount}
                onChange={(e) =>
                  setDraft((p) => ({
                    ...p,
                    mind: { ...p.mind, breaksCount: Number(e.target.value) },
                  }))
                }
              />
            </div>
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Alcohol drinks</span>
              <span className="numeral">{totalAlcohol}</span>
            </span>
            <input
              type="range"
              min={0}
              max={6}
              step={1}
              value={totalAlcohol}
              onChange={(e) => updateMealSummary({ totalAlcohol: Number(e.target.value) })}
            />
          </label>

          <label className="field-label">
            <span className="field-header">
              <span>Dinner time</span>
            </span>
            <input
              type="time"
              className="field-input"
              value={primaryMeal.time}
              onChange={(e) => updateMealSummary({ time: e.target.value })}
            />
          </label>
        </div>

        <Suspense fallback={null}>
          <PostureCheckPanel
            currentHint={draft.optional?.postureScoreHint}
            onApplyScore={(score) =>
              setDraft((p) => ({
                ...p,
                optional: { ...p.optional, postureScoreHint: score },
              }))
            }
          />
        </Suspense>

        <div style={{ display: 'flex', gap: '0.625rem', flexWrap: 'wrap', paddingTop: '0.25rem' }}>
          <button type="button" className="btn-primary" onClick={() => void handleSave()}>
            Save daily log
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setDraft(buildDefaultDraft(latestLog))}
          >
            Reset to latest saved
          </button>
        </div>
      </section>

      {/* Right: Live Reactive Twin Preview */}
      <aside className="detail-panel" aria-label="Live twin reaction preview">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ fontSize: '1.15rem', fontWeight: 700 }}>Live Twin Reaction</h2>
          <span className="estimate-tag">real-time preview</span>
        </div>

        {livePreview ? (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.5rem' }}>
              <div style={{ padding: '0.6rem', background: 'var(--bg-paper)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--ink-subtle)' }}>Recovery</div>
                <div className="numeral" style={{ fontSize: '1.4rem', fontWeight: 700 }}>
                  {Math.round(livePreview.vitals.recovery)}
                  {savedBaseline ? (
                    <span
                      style={{ fontSize: '0.82rem', marginLeft: '0.35rem' }}
                      className={
                        livePreview.vitals.recovery - savedBaseline.vitals.recovery >= 0
                          ? 'delta-pos'
                          : 'delta-neg'
                      }
                    >
                      {livePreview.vitals.recovery - savedBaseline.vitals.recovery >= 0 ? '+' : ''}
                      {(livePreview.vitals.recovery - savedBaseline.vitals.recovery).toFixed(1)}
                    </span>
                  ) : null}
                </div>
              </div>

              <div style={{ padding: '0.6rem', background: 'var(--bg-paper)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--ink-subtle)' }}>HRV est.</div>
                <div className="numeral" style={{ fontSize: '1.4rem', fontWeight: 700 }}>
                  {Math.round(livePreview.vitals.hrvEst)} ms
                </div>
              </div>

              <div style={{ padding: '0.6rem', background: 'var(--bg-paper)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--ink-subtle)' }}>Resting HR est.</div>
                <div className="numeral" style={{ fontSize: '1.4rem', fontWeight: 700 }}>
                  {Math.round(livePreview.vitals.restingHrEst)} bpm
                </div>
              </div>

              <div style={{ padding: '0.6rem', background: 'var(--bg-paper)', borderRadius: 'var(--radius-sm)' }}>
                <div style={{ fontSize: '0.75rem', color: 'var(--ink-subtle)' }}>Sleep debt</div>
                <div className="numeral" style={{ fontSize: '1.4rem', fontWeight: 700 }}>
                  {livePreview.vitals.sleepDebtHours.toFixed(1)} h
                </div>
              </div>
            </div>

            <div>
              <h3 style={{ fontSize: '0.92rem', fontWeight: 600, marginBottom: '0.35rem' }}>
                Six systems under draft inputs
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                {SYSTEM_IDS.map((id) => {
                  const sys = livePreview.systems[id];
                  const baseScore = savedBaseline?.systems[id].score ?? sys.score;
                  const diff = sys.score - baseScore;
                  return (
                    <div
                      key={id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: '0.86rem',
                        padding: '0.35rem 0',
                        borderBottom: '1px solid var(--border-hairline)',
                      }}
                    >
                      <span>{sys.name}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        {Math.abs(diff) >= 0.2 ? (
                          <span className={diff >= 0 ? 'delta-pos' : 'delta-neg'}>
                            {diff >= 0 ? '+' : ''}
                            {diff.toFixed(1)}
                          </span>
                        ) : null}
                        <span className="numeral" style={{ fontWeight: 700 }}>
                          {Math.round(sys.score)}
                        </span>
                        <span className={`band-badge band-${sys.band}`}>{sys.band}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="detail-section-block">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                <span style={{ fontSize: '0.84rem', fontWeight: 600 }}>AI Impact Details</span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ minHeight: '32px', padding: '0 0.65rem', fontSize: '0.78rem' }}
                  disabled={explainingImpact}
                  onClick={() => void handleExplainImpact()}
                >
                  <IconSparkle size={14} />
                  {explainingImpact ? 'Explaining...' : 'Explain impact'}
                </button>
              </div>
              {aiImpactText ? (
                <div
                  role="status"
                  style={{
                    padding: '0.6rem 0.75rem',
                    borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg-paper)',
                    border: '1px solid var(--border-hairline)',
                    fontSize: '0.83rem',
                    lineHeight: 1.48,
                    color: 'var(--ink-muted)',
                  }}
                >
                  {aiImpactText}
                </div>
              ) : (
                <p style={{ fontSize: '0.78rem', color: 'var(--ink-subtle)' }}>
                  Tap &ldquo;Explain impact&rdquo; for a plain-language summary of how these sliders shift your twin.
                </p>
              )}
            </div>
          </>
        ) : null}
      </aside>
    </div>
  );
}
